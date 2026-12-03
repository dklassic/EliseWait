CREATE SCHEMA IF NOT EXISTS trash_guide;
CREATE TABLE IF NOT EXISTS trash_guide.features (
    layer text NOT NULL CHECK (layer IN ('stops', 'facilities')),
    source_id text NOT NULL,
    id text NOT NULL,
    area text NOT NULL,
    data jsonb NOT NULL,
    position geography(Point,4326),
    PRIMARY KEY (source_id,id)
);
CREATE INDEX IF NOT EXISTS features_position ON trash_guide.features USING gist(position);
CREATE INDEX IF NOT EXISTS features_area_route ON trash_guide.features (area,(data->>'route_id')) WHERE layer='stops';
CREATE INDEX IF NOT EXISTS features_area_district ON trash_guide.features (area,(data->>'district'));
CREATE TABLE IF NOT EXISTS trash_guide.metadata (
    id integer PRIMARY KEY CHECK (id=1),
    data jsonb NOT NULL
);
