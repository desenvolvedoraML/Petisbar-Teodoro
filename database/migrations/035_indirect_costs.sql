BEGIN;

CREATE TABLE IF NOT EXISTS indirect_costs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL,
  cost_type text NOT NULL CHECK (cost_type IN ('recurring', 'usage_based', 'credit_balance', 'credit_purchase')),
  amount numeric(12,2) CHECK (amount IS NULL OR amount >= 0),
  currency char(3),
  cadence text CHECK (cadence IN ('monthly', 'variable', 'once')),
  status text NOT NULL CHECK (status IN ('verified', 'reported', 'needs_confirmation', 'reconcile', 'not_configured')),
  starts_on date,
  expires_on date,
  verified_on date,
  note text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  CHECK (expires_on IS NULL OR starts_on IS NULL OR expires_on >= starts_on)
);

CREATE INDEX IF NOT EXISTS indirect_costs_active_type_idx
  ON indirect_costs (is_active, cost_type, name);

INSERT INTO indirect_costs (code, name, cost_type, amount, currency, cadence, status, starts_on, expires_on, verified_on, note, is_active)
VALUES
  ('chatgpt-subscription', 'ChatGPT', 'recurring', 100.00, NULL, 'monthly', 'needs_confirmation', NULL, NULL, '2026-12-03',
   'Valor mensal informado pela Lívia: 100$. Moeda e plano atual pendentes. E-mail da OpenAI de 20/07/2026 registra ChatGPT Plus por R$ 99,90/mês após o primeiro mês grátis; esse comprovante antigo não confirma a cobrança atual.', true),
  ('petisbar-vps', 'VPS Locaweb', 'recurring', 30.00, NULL, 'monthly', 'reported', NULL, NULL, '2026-12-03',
   'Valor mensal de 30$ informado pela Lívia. E-mail da Locaweb confirma a instalação da VPS em 07/10/2026, mas não informa preço. Moeda e cobrança ainda não conferidas.', true),
  ('petisbar-esim', 'eSIM', 'recurring', 30.00, NULL, 'monthly', 'reported', NULL, NULL, '2026-12-03',
   'Valor mensal de 30$ informado pela Lívia. Moeda, operadora e cobrança ainda não conferidas; ofertas comerciais encontradas não comprovam o plano contratado.', true),
  ('google-cloud-usage', 'Google Cloud — uso', 'usage_based', 0.00, 'BRL', 'variable', 'verified', NULL, NULL, '2026-12-03',
   'Painel do Google Cloud do Petisbar consultado em 03/12/2026 mostrava custo de R$ 0,00 no mês. Acompanhar consumo real mensal; este item não é mensalidade fixa.', true),
  ('google-cloud-credit-reported', 'Google Cloud — crédito de US$ 200 informado', 'credit_purchase', 200.00, NULL, 'once', 'reconcile', NULL, NULL, '2026-12-03',
   'Crédito de 200$ informado pela Lívia, ainda sem confirmação de moeda ou compra no painel consultado. Não lançar como despesa nem somar ao custo mensal até reconciliar.', true),
  ('google-cloud-welcome-credit', 'Google Cloud — crédito promocional de boas-vindas', 'credit_balance', 1779.29, 'BRL', 'once', 'verified', '2026-10-14', '2027-01-13', '2026-12-03',
   'Painel consultado em 03/12/2026: R$ 1.779,29 disponíveis (100%), crédito promocional, com vencimento em 13/01/2027. Crédito promocional, não despesa paga.', true),
  ('meta-business', 'Meta', 'recurring', NULL, NULL, 'monthly', 'not_configured', NULL, NULL, '2026-12-03',
   'Ainda não configurado; nenhum valor recorrente identificado.', false)
ON CONFLICT (code) DO NOTHING;

COMMIT;
