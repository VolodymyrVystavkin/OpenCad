-- The application can manage its own tables without database administrator privileges.
\getenv app_password OPENCAD_DB_PASSWORD
CREATE ROLE opencad LOGIN PASSWORD :'app_password';
GRANT USAGE, CREATE ON SCHEMA public TO opencad;
-- Development tests create and remove isolated schemas.
GRANT CREATE ON DATABASE opencad TO opencad;
