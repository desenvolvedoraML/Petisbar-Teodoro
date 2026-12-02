BEGIN;

CREATE TABLE IF NOT EXISTS order_print_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id text NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  print_type text NOT NULL DEFAULT 'comanda',
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','acknowledged')),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  requested_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  acknowledged_at timestamptz,
  UNIQUE (order_id, print_type)
);

CREATE TABLE IF NOT EXISTS delivery_routes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  route_number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  driver_id uuid REFERENCES delivery_drivers(id),
  status text NOT NULL DEFAULT 'rascunho' CHECK (status IN ('rascunho','confirmada','em_rota','concluida','substituida','cancelada')),
  area_keys text[] NOT NULL DEFAULT '{}',
  algorithm text NOT NULL DEFAULT 'area_balanceada_v1',
  generated_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS delivery_route_stops (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  route_id uuid REFERENCES delivery_routes(id) ON DELETE SET NULL,
  order_id text NOT NULL UNIQUE REFERENCES orders(id) ON DELETE RESTRICT,
  area_key text NOT NULL,
  area_label text NOT NULL,
  sequence_no integer,
  status text NOT NULL DEFAULT 'escaneado' CHECK (status IN ('escaneado','em_rota','entregue','cancelado')),
  scanned_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz,
  created_by uuid REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS delivery_routes_status_idx ON delivery_routes(status, created_at DESC);
CREATE INDEX IF NOT EXISTS delivery_route_stops_route_idx ON delivery_route_stops(route_id, sequence_no);
CREATE INDEX IF NOT EXISTS delivery_route_stops_pending_idx ON delivery_route_stops(status, route_id) WHERE route_id IS NULL;

COMMIT;
