-- +goose Up
CREATE TABLE vt_upload (
  id bigserial PRIMARY KEY, file_id bigint NOT NULL REFERENCES sys_file(id),
  source varchar(6) NOT NULL DEFAULT 'WEB' CHECK (source IN ('WEB','MOBILE','ZALO')),
  status varchar(10) NOT NULL DEFAULT 'QUEUED' CHECK (status IN ('QUEUED','EXTRACTING','REVIEW','DONE','FAILED')),
  attempts int NOT NULL DEFAULT 0, model varchar(100), raw_json jsonb, error text,
  uploaded_by bigint, created_at timestamptz NOT NULL DEFAULT now(), processed_at timestamptz
);
CREATE INDEX ON vt_upload (status) WHERE status IN ('QUEUED','EXTRACTING');
CREATE TABLE vt_ticket (
  id bigserial PRIMARY KEY, upload_id bigint REFERENCES vt_upload(id),
  ticket_no varchar(50), weigh_time timestamptz, vehicle_plate varchar(20), driver_name varchar(200),
  customer varchar(300), goods_name varchar(300),
  gross_kg numeric(12,3), tare_kg numeric(12,3), net_kg numeric(12,3),
  unit_price numeric(15,0), price_unit varchar(4) DEFAULT 'TON' CHECK (price_unit IN ('KG','TON')),
  amount numeric(15,0),
  confidence jsonb, issues jsonb, touched jsonb,
  status varchar(9) NOT NULL DEFAULT 'REVIEW' CHECK (status IN ('REVIEW','CONFIRMED','REJECTED')),
  confirmed_by bigint, confirmed_at timestamptz, ld_trip_id bigint REFERENCES ld_trip(id),
  wms_doc_no varchar(50), note text,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz, updated_by bigint,
  deleted_at timestamptz, deleted_by bigint
);
CREATE UNIQUE INDEX vt_ticket_no_uq ON vt_ticket (ticket_no) WHERE status = 'CONFIRMED' AND deleted_at IS NULL;
CREATE INDEX ON vt_ticket (vehicle_plate, weigh_time);
ALTER TABLE ld_trip ADD CONSTRAINT ld_trip_vt_ticket_fk FOREIGN KEY (vt_ticket_id) REFERENCES vt_ticket(id);

-- +goose Down
ALTER TABLE ld_trip DROP CONSTRAINT ld_trip_vt_ticket_fk;
DROP TABLE vt_ticket, vt_upload;
