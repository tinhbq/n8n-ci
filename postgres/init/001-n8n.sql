-- n8n owns the database selected by POSTGRES_DB.
-- Do not add application/business tables to this database.
SELECT current_database() AS initialized_n8n_database;
