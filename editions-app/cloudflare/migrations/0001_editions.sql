CREATE TABLE Session (
    id TEXT NOT NULL PRIMARY KEY,
    shop TEXT NOT NULL,
    payload TEXT NOT NULL
);
CREATE INDEX Session_shop_idx ON Session(shop);

CREATE TABLE CardEdition (
    id TEXT NOT NULL PRIMARY KEY,
    title TEXT NOT NULL,
    editionNumber TEXT NOT NULL,
    fulfillmentSku TEXT NOT NULL UNIQUE
);

CREATE TABLE GarmentTag (
    id TEXT NOT NULL PRIMARY KEY,
    shop TEXT NOT NULL,
    codeHash TEXT NOT NULL UNIQUE,
    variantId TEXT NOT NULL,
    sku TEXT NOT NULL,
    productTitle TEXT,
    variantTitle TEXT,
    imageUrl TEXT,
    stockistId TEXT,
    stockistName TEXT,
    editionId TEXT NOT NULL REFERENCES CardEdition(id) ON UPDATE CASCADE ON DELETE RESTRICT
);
CREATE INDEX GarmentTag_shop_stockistId_idx ON GarmentTag(shop, stockistId);

CREATE TABLE Claim (
    id TEXT NOT NULL PRIMARY KEY,
    shop TEXT NOT NULL,
    customerId TEXT NOT NULL,
    tagId TEXT NOT NULL UNIQUE REFERENCES GarmentTag(id) ON UPDATE CASCADE ON DELETE RESTRICT,
    createdAt TEXT NOT NULL
);
CREATE INDEX Claim_shop_customerId_createdAt_idx ON Claim(shop, customerId, createdAt);

CREATE TABLE MailingRequest (
    id TEXT NOT NULL PRIMARY KEY,
    claimId TEXT NOT NULL UNIQUE REFERENCES Claim(id) ON UPDATE CASCADE ON DELETE RESTRICT,
    addressBox TEXT NOT NULL,
    createdAt TEXT NOT NULL,
    completedAt TEXT
);
CREATE INDEX MailingRequest_createdAt_idx ON MailingRequest(createdAt);
CREATE INDEX MailingRequest_completedAt_id_idx ON MailingRequest(completedAt, id);

INSERT INTO CardEdition (id, title, editionNumber, fulfillmentSku)
VALUES ('blue-study', 'Blue Study', '01', 'BLUE-STUDY-01');
