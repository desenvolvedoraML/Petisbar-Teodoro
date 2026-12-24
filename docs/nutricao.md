# Nutrição estimada no ERP

A migração 047 acrescenta uma coluna JSONB opcional em cada cadastro existente. Os dados antigos permanecem sem perfil. O servidor valida os perfis e preserva os campos quando um cliente antigo os omite. Os totais são calculados sob demanda.

## Conferência na cozinha

1. Em Produtos → Ingredientes, edite o insumo e abra **Nutrição por 100 g ou 100 ml**. Use uma fonte compatível com o estado do alimento pesado. Se o rótulo informa valores por porção, converta para 100 g ou 100 ml antes de cadastrar. Registre fonte, referência, estado e data. Zero indica um valor confirmado. Marque como completo somente após conferir os quatro valores.
2. Use **Não aplicável** para materiais não comestíveis. As categorias Embalagens e Descartáveis e as linhas de embalagem das receitas são excluídas automaticamente. Para latas ou unidades, informe o conteúdo de uma unidade na mesma base do perfil. Para converter massa em volume ou vice-versa, informe densidade em g/ml.
3. Na preparação intermediária, informe o rendimento medido após o preparo e marque como completa após revisão. Para usar 80 g de um recheio que rendeu 800 g, vincule a preparação e use 10% dos nutrientes do lote. Evite repetir os insumos do recheio no produto final.
4. Na ficha, abra **Porções, perdas e fritura**. O rendimento líquido já incorpora perdas. O percentual fica registrado para controle. Use quantidades comestíveis líquidas para descartes. O cálculo não estima retenção de nutrientes pelo cozimento. Para fritura, selecione uma linha de óleo e informe a massa absorvida em gramas. Separe óleo de fritura e óleo incorporado à receita.
5. O peso ou volume da porção prevalece quando há rendimento medido. Sem tamanho explícito, divide-se o lote pelo número de porções. Na ficha de venda, o padrão é o rendimento usado pelo estoque. Ajustar porções nutricionais não altera o consumo de estoque. Confira se a porção corresponde à unidade vendida.
6. Confira o painel e simule as opções. Produtos industrializados precisam de ficha vinculando o insumo. Uma opção com produto associado usa o modo de estoque e, se neutro, o modo de preço. Opções sem composição identificável ficam pendentes. Revise em especial sabores, brindes e complementos.

## API e publicação

A rota autenticada `POST /api/v1/nutrition/preview` exige `catalog.read`. Envie `{"lines":[{"productId":"p-br001","quantity":2,"options":{}}]}`. Para combos, inclua cada linha selecionada com a quantidade efetiva e suas opções. A resposta contém `data.total` e `data.missing`. Pendências bloqueiam o total. A rota calcula estimativas e não valida elegibilidade comercial de promoções.

O cardápio mantém `nutritionPreview` desativado. Uma futura publicação requer validação dos dados e aprovação, além de uma integração pública que exponha apenas resultados aprovados. Não disponibilize credenciais administrativas ao cliente.
