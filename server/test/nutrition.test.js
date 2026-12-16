import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {ingredientNutrition,recipeNutrition} from '../src/domain/nutrition.js';

const {calculate,selection} = Nutrition;
const profile = {status:'complete',base:'g',kcal:100,protein:4,carbs:12,fat:4};
const ingredient = (id, data={}) => ({id,nome:id,nutrition:{...profile,...data}});
const row = (ingredientId,quantity,unit='g') => ({ingredientId,quantity,unit});
const recipe = (id,items,nutrition={}) => ({produtoId:id,items,nutrition,rendimento:1});
const stores = readFileSync(new URL('../../js/stores.js',import.meta.url),'utf8');
const seed = name => vm.runInNewContext(stores.split("const "+name+" = ")[1].split("];")[0]+"]");

test('batata recheada da ficha f-br001 mantém custos e exclui embalagem e guardanapos',()=>{
  const sheet=seed('SEED_FICHAS').find(s=>s.id==='f-br001');
  const ingredients=seed('SEED_INGREDIENTES');
  const before=calculate(sheet,ingredients);
  assert.equal(before.recipe,null);
  assert.equal(before.missing.length,7);
  // Synthetic nutrient values only, using the real ingredient quantities.
  for(const i of ingredients) if(i.categoria!=='Embalagens') i.nutrition={...profile,base:i.unidade==='L'?'ml':'g'};
  const cost=vm.runInNewContext(stores.slice(stores.indexOf('const _UNIT_MAP'),stores.indexOf('/* Calcula custo de um produto'))+';calcIngredienteCost');
  const packaging=sheet.itens.filter(r=>['i-042','i-032'].includes(r.ingredienteId));
  const expense=()=>packaging.reduce((v,r)=>v+cost(ingredients.find(i=>i.id===r.ingredienteId),r.quantidade,r.unidade),0);
  assert.equal(expense(),1.3);
  assert.equal(calculate(sheet,ingredients).serving.kcal,442);
  assert.equal(expense(),1.3);
  sheet.itens[0].quantidade=200;
  assert.equal(calculate(sheet,ingredients).recipe.kcal,392);
});

test('recheio preparado usa rendimento final e não desconta perdas duas vezes',()=>{
  const prep={id:'frango',recipeType:'preparation',status:'ready',outputYield:800,outputUnit:'g',
    nutrition:{loss:20},items:[row('carne',1,'kg'),{isPackaging:true}]};
  const sheet=recipe('batata',[row('batata',250),{preparationId:'frango',quantity:80,unit:'g'}],{output:300,unit:'g',portions:2,portionSize:150});
  const run=()=>calculate(sheet,[ingredient('batata'),ingredient('carne')],[prep]);
  assert.equal(run().recipe.kcal,350);
  assert.equal(run().serving.kcal,175);
  assert.ok(Math.abs(run().hundred.protein-14/3)<1e-9);
  prep.outputYield=null;
  assert.equal(run().recipe,null);
  prep.outputYield=800;
  prep.items.push(sheet.items[1]);
  assert.equal(run().recipe,null);
});

test('batidinha 300 e 500 ml com conversão de litros e densidade',()=>{
  const acai=ingredient('acai',{density:1.1});
  for (const ml of [300,500]) {
    const sheet=recipe('bebida',[row('acai',ml/1000,'L')],{output:ml,unit:'ml'});
    const result=calculate(sheet,[acai]);
    assert.equal(result.unit,'ml');
    assert.ok(Math.abs(result.serving.kcal-ml*1.1)<1e-9);
    assert.ok(Math.abs(result.hundred.kcal-110)<1e-9);
    assert.equal(calculate(sheet,[ingredient('acai')]).recipe,null);
  }
});

test('óleo absorvido substitui a linha sem alterar estoque, materiais não aplicáveis ficam fora',()=>{
  const sheet=recipe('frita',[row('batata',100),row('óleo',50),row('papel',1,'un')],{oilId:'óleo',oilGrams:5});
  const inputs=[ingredient('batata'),ingredient('óleo',{kcal:900}),ingredient('papel',{status:'na'})];
  assert.equal(calculate(sheet,inputs).recipe.kcal,145);
  assert.equal(sheet.items[1].quantity,50);
  sheet.nutrition.oilGrams=51;
  assert.equal(calculate(sheet,inputs).recipe,null);
});

test('combo soma seleção efetiva, multiplicidades, adicional e refrigerante por unidade',()=>{
  const products=[{id:'batata',optionGroups:[{key:'extra',type:'checkbox',options:[
    {value:'queijo',stockMode:'add',priceProductId:'extra'}]}]},
    {id:'refri',optionGroups:[{key:'sodaFlavor',type:'radio',required:true,options:[
      {value:'limao',priceMode:'replace',stockMode:'none',priceProductId:'lata'}]}]}];
  const sheets=[recipe('batata',[row('b',250)]),recipe('extra',[row('q',30)]),recipe('lata',[row('r',1,'un')])];
  const inputs=[ingredient('b'),ingredient('q'),ingredient('r',{base:'ml',unitSize:350,kcal:40})];
  const lines=[{productId:'batata',quantity:2,options:{}}];
  const run=()=>selection(lines,products,sheets,inputs).total;
  assert.equal(run().kcal,500);
  lines[0].options.extra=['queijo'];
  assert.equal(run().kcal,560);
  lines.push({productId:'refri',quantity:1,options:{sodaFlavor:'limao'}});
  assert.equal(run().kcal,700);
  delete inputs[2].nutrition.unitSize;
  assert.equal(run(),null);
});

test('validação aceita zero confirmado, rejeita perfil incompleto declarado completo e medidas inválidas',()=>{
  assert.equal(ingredientNutrition.safeParse(profile).success,false);
  assert.equal(ingredientNutrition.safeParse({...profile,source:'TBCA',reference:'teste',state:'cru',date:'2026-01-01',fat:0}).success,true);
  for(const n of [{loss:101},{oilId:'x'},{density:0},{portions:1.5},{output:-1}])
    assert.equal(recipeNutrition.safeParse({...n,unit:'g'}).success,false);
});

test('cardápio desativado por padrão e simulação privada acompanha adicionais e combo',async()=>{
  const input={name:'custom-extra',dataset:{},type:'checkbox',value:'queijo'};
  const root={querySelector:()=>null,querySelectorAll:()=>[input],append(){}};
  const document={addEventListener(){},getElementById:()=>root};
  const script=readFileSync(new URL('../../js/cardapio.js',import.meta.url),'utf8');
  const menu=vm.runInNewContext(script+';Cardapio',{document});
  assert.equal(menu.nutritionPreview,null);
  await menu.refreshNutrition();
  let lines;
  menu.nutritionPreview=async selection=>{lines=selection;return {total:null}};
  menu.pendingCustomization={product:{id:'batata'}};
  await menu.refreshNutrition();
  assert.deepEqual(JSON.parse(JSON.stringify(lines)),[{productId:'batata',quantity:1,options:{extra:['queijo']}}]);
  menu.pendingCombo={};
  root.querySelectorAll=()=>['batata','batata','lata'].map(value=>({
    querySelector:()=>({value}),querySelectorAll:()=>[]
  }));
  await menu.refreshNutrition();
  assert.equal(lines.map(l=>l.productId).join(','),'batata,batata,lata');
});
