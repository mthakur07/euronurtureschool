# Euro Nurture School

Use Node.js 24.5+ and run `npm ci` in this folder. Run `npm test` for the admissions and staff account checks.

## Local preview

Run `node server.mjs --preview`. Open [Staff portal](http://127.0.0.1:3000/staff.html) and sign in with username `owner` and the temporary password shown in the terminal. Use fictional details. Preview data and staff accounts are cleared when the process stops.

Under **Staff management**, add a receptionist with a unique username and a temporary password of at least 14 characters. The receptionist signs in with that account and changes the password before using **Admissions**. Use **Add enquiry** for phone, WhatsApp and walk-in enquiries. Website form submissions appear automatically. Staff can assign an enquiry and update its status, date and latest note. On scheduled visits, the date field records the visit date. Dashboard due dates use Asia/Kolkata time.

Owners can manage admin and receptionist accounts. Admins manage receptionists. Receptionists use the shared admissions inbox. Each staff member can change their own password. Account changes and deactivation invalidate that account's existing sessions.

## MySQL setup

1. Create a MySQL 8 database (for example, `euro_nurture`) with utf8mb4 and a dedicated account with CREATE, ALTER, SELECT, INSERT and UPDATE on that database. On an existing installation, back up the database and use the existing database name. The app adds follow-up columns, maps existing enquiries to New or Contacted, and creates the staff table.
2. For first startup, run `./password.ps1` in PowerShell. Put the resulting `STAFF_HASH` line in a private `.env` beside `server.mjs`. This creates the initial `owner` account. On an earlier installation, the existing hash can be reused. After the account exists, password changes happen in the portal.
3. Add `MYSQL_URL=mysql://school:ENCODED_PASSWORD@127.0.0.1:3306/euro_nurture` to `.env`, using your actual database account and percent-encoded password. Use a local database or a secure tunnel.
4. Run `npm start`, sign in as `owner`, and use fictional records to verify the workflow. Restart the server and verify that the records and staff accounts persist.

## Deployment

On Hostinger, select Node.js 24, Express and `index.js` as the entry file. Use `NODE_ENV=production` and set `STAFF_HASH` for initial owner setup. The app accepts the Hostinger MySQL wizard's `DATABASE_URL` or a manually configured `MYSQL_URL`. It listens on the hosting platform's `PORT`.

For a self-managed HTTPS reverse proxy on the same server, set `HOST=127.0.0.1` and `NODE_ENV=production` and point the proxy to the app port. Run one app process. Configure per-client throttling and trusted proxy handling for the deployment. Sessions expire after one hour or process restart. The desk records the latest follow-up note and date. Staff review the dashboard for upcoming actions.

Review school recognition details, stock photos, the privacy notice, retention and database backups before handling real family data.
