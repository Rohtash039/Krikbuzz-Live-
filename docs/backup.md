# Backup and restore

Everything the app keeps is in Postgres. Redis holds only rate limits and messages in flight, so
it needs no backup.

Run for real on a local copy on 26 December 2026: row counts matched after the restore,
`leaderboard:verify` passed and the app started on it. Nothing hosted has been tried.

## Local database (Docker Compose)

PowerShell, from the project folder. The dump is written inside the container and copied out, so
the shell never touches the binary file.

```powershell
docker exec krickbuzz-postgres-1 pg_dump -U krik -Fc -f /tmp/krik.dump krik
docker cp krickbuzz-postgres-1:/tmp/krik.dump ..\krik-backup.dump
```

Keep the file outside the project folder, and a copy off this machine.

## Restore

Restore into a **new** database first and check it, so a bad backup never replaces a good database.

```powershell
docker cp ..\krik-backup.dump krickbuzz-postgres-1:/tmp/restore.dump
docker exec krickbuzz-postgres-1 createdb -U krik krik_restore
docker exec krickbuzz-postgres-1 pg_restore -U krik -d krik_restore --no-owner --exit-on-error /tmp/restore.dump
```

Check it: row counts, leaderboard totals, and that the app starts on it.

```powershell
docker exec krickbuzz-postgres-1 psql -U krik -d krik_restore -c "SELECT (SELECT count(*) FROM users) users, (SELECT count(*) FROM matches) matches, (SELECT count(*) FROM predictions) predictions, (SELECT count(*) FROM chat) chat"
$env:DATABASE_URL = "postgres://krik:krik@localhost:5433/krik_restore"
npm run leaderboard:verify
npm start
```

Once it is right, stop the app and swap the names. This **replaces** the current database:

```powershell
docker exec krickbuzz-postgres-1 psql -U krik -d postgres -c "ALTER DATABASE krik RENAME TO krik_old" -c "ALTER DATABASE krik_restore RENAME TO krik"
```

## Hosted database (Supabase) — not tested

The same two tools, given the connection string. Use the **session mode** (or direct) connection:
`pg_dump`, the simulator's lock and the per-connection time limits all need it. `pg_dump` must be
at least as new as the server.

```powershell
docker run --rm -v ${PWD}:/out postgres:17-alpine pg_dump "<connection string>" -Fc --no-owner -f /out/krik-hosted.dump
```

The connection string contains the password, so do not paste it into scripts or chat. Check what
your plan backs up by itself before relying on it.

## After a restore or a deploy

If an older version of the app was writing to the database at the same time, leaderboard totals
may lag behind. `npm run leaderboard:verify` says so, and `npm run leaderboard:rebuild` puts it
right; both are safe while the app runs.
