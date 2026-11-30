-- Plan 04b: the guards of 0033 call actor_manages() as the app role.
GRANT EXECUTE ON FUNCTION actor_manages() TO diesel_app;
