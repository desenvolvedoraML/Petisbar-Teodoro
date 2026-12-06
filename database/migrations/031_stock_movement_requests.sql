CREATE TABLE stock_movement_requests (
  user_id uuid NOT NULL REFERENCES users(id),
  request_key uuid NOT NULL,
  request_hash text NOT NULL,
  movement_id text REFERENCES stock_movements(id) ON DELETE SET NULL,
  PRIMARY KEY (user_id, request_key)
);
