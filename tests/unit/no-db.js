// Loaded before every unit test: they must never reach a database, least of all a real one.
process.env.DATABASE_URL = 'postgres://nobody:nothing@127.0.0.1:1/unit_tests_use_no_database';
