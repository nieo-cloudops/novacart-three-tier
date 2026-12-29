ALTER TABLE orders
  MODIFY COLUMN status ENUM('pending_payment','placed','processing','shipped','delivered','cancelled') NOT NULL DEFAULT 'placed',
  ADD COLUMN payment_method ENUM('cod','razorpay','stripe') NOT NULL DEFAULT 'cod' AFTER payment_status,
  ADD COLUMN payment_provider_order_id VARCHAR(191) NULL AFTER payment_method,
  ADD COLUMN payment_provider_payment_id VARCHAR(191) NULL AFTER payment_provider_order_id,
  ADD COLUMN payment_expires_at DATETIME NULL AFTER payment_provider_payment_id,
  ADD UNIQUE KEY uq_orders_payment_provider_order (payment_provider_order_id),
  ADD KEY idx_orders_pending_payment (status, payment_expires_at);

CREATE TABLE payment_events (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  provider ENUM('razorpay','stripe') NOT NULL,
  provider_event_id VARCHAR(191) NOT NULL,
  order_id BIGINT UNSIGNED NULL,
  event_type VARCHAR(100) NOT NULL,
  received_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_payment_events_provider_event (provider, provider_event_id),
  KEY idx_payment_events_order (order_id),
  CONSTRAINT fk_payment_events_order FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE SET NULL
);
