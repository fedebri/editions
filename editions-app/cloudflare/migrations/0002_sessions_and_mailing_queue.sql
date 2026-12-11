ALTER TABLE Session ADD COLUMN storedAt INTEGER NOT NULL DEFAULT 0;

CREATE INDEX MailingRequest_pending_order_idx ON MailingRequest(completedAt, createdAt, id);
DROP INDEX MailingRequest_createdAt_idx;
