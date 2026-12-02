# Deva Medical Center — website, booking, WhatsApp bot & staff portal

A complete, self-hosted hospital website:

- **Public website** — modern responsive design with services, doctors, live weekly schedules, news, contact/map and a floating WhatsApp button.
- **Online booking** — service → doctor → date → only free time slots → details. The patient instantly gets a booking reference and a confirmation message (text you can edit).
- **Patient tracking** — patients enter reference + phone to see a live timeline (Booked → Confirmed → Checked in → With the doctor → Completed), how many patients are ahead of them today, and can cancel.
- **WhatsApp assistant** — patients send “Hi” and can book (using real doctor availability), list/track, cancel, see services & hours, view doctors' schedules, or ask for a human. Reception can take over any chat from the inbox.
- **Staff portal** (`/admin`) for super admin, admins and receptionists:
  - Dashboard with live queue (one-click Check in → Send to doctor → Complete), 7-day chart, doctor load, channels
  - Appointments: filter, search, change status, reschedule, notes, walk-in bookings, printable slip, CSV export
  - Patients: records, history, edit, delete
  - Doctors & schedules: add/edit/delete doctors, photos, services, **weekly hours** and **leave / special days**
  - Services, News & posts (post, update, pin, unpublish, delete)
  - Website & clinic info: name, logo, contacts, hours, homepage text, statistics, colours, booking rules, patient messages
  - **Daily report**: printable A4 / Save as PDF (by doctor, service, channel, full list, new patients, revenue, signature lines)
  - **Staff & access** (super admin only): create accounts and tick exactly which areas each person can see or change
  - Activity log of every change

## Run it

Requires **Node.js 22.5 or newer** (free from https://nodejs.org). Everything else is included.

- **Windows:** double-click `start.bat`
- **macOS / Linux:** run `./start.sh`
- **Any system:** `npm start`

Open http://localhost:3000 for the website and http://localhost:3000/admin for the staff portal.

## Database

The package ships with a **ready database** already filled with Deva Medical Center's information:

| File | What it is |
|---|---|
| `data/hospital.db` | The live SQLite database the website uses: clinic info & settings, 8 services, 10 doctors with weekly schedules, 6 slideshow slides, 4 blog posts and 3 staff accounts. Appointments, patients and WhatsApp messages are added here as the site is used. |
| `data/database.sql` | The same data as plain SQL (schema + rows), for inspection or importing into another SQLite tool. Regenerate any time with `npm run export-sql`. |
| `public/img`, `public/media` | Logo files and the dentistry video used by the slideshow. |
| `uploads/` | Photos and videos uploaded from the staff portal are saved here. |

**Backups.** Sign in as super admin → **Staff & access → Download database backup** to download a complete copy of the live database at any moment (safe to do while the site is running). Also keep a copy of the `uploads/` folder. To restore, stop the site, replace `data/hospital.db` with the backup file (renamed to `hospital.db`), and start it again.

**Starting empty instead.** Delete the `data` folder before starting: a new database is created automatically (with the Deva demo content unless `SEED_DEMO=0` is set in `.env`).

You can open `data/hospital.db` with any SQLite viewer, e.g. the free *DB Browser for SQLite*. Stop the website before editing it there.

### First sign-in

| Role | Email | Password |
|---|---|---|
| Super admin | superadmin@devamc.com | ChangeMe123! *(must be changed at first sign-in)* |
| Admin (demo) | admin@devamc.com | Admin123! |
| Receptionist (demo) | reception@devamc.com | Reception123! |

Delete or disable the demo accounts in **Staff & access** before going live. Set `SEED_DEMO=0` before the first start to begin with an empty hospital (no demo doctors/services/posts/staff).

## Roles & permissions

The **super admin** always has full access and is the only one who can manage staff. For every other account the super admin ticks the areas they can use:

view dashboard · view appointments · manage appointments · view patients · manage patients · services · doctors · doctor schedules · news & posts · website & clinic info · daily reports · WhatsApp · activity log

“Receptionist defaults” and “Admin defaults” buttons fill in a sensible starting set. Access is enforced on the server, not just hidden in the menu.

## Connect WhatsApp (Meta WhatsApp Cloud API)

You can test the full bot right away in **Staff portal → WhatsApp → Test the bot** (nothing is sent to a phone; bookings made there are real).

To connect your real number:

1. Put the site on a public **HTTPS** address (see Deploy).
2. At developers.facebook.com create an app, add **WhatsApp**, and add your business number.
3. Copy the **Phone number ID** and create a **permanent access token** (Business settings → System users, permission `whatsapp_business_messaging`).
4. In WhatsApp → Configuration set **Callback URL** to `https://YOUR-DOMAIN/webhook/whatsapp`, **Verify token** to the value shown in the portal (default `deva-verify`), and subscribe to **messages**.
5. In the portal paste the token, phone number ID and **App secret**, tick **Enable**, save. Send “Hi” to your number.

Notes: replies to patients are free-form text inside WhatsApp's 24-hour customer-service window. Status updates you start later (e.g. “your appointment was moved”) outside that window need a Meta-approved message template. Every message — sent, failed or received — is logged in the inbox.

## Put it online with Render (recommended)

Netlify and other "static" hosts cannot run this website: it is a program with a database, not a set of plain pages. Use a host that runs Node.js with a permanent disk. Render is set up for you in `render.yaml`.

Cost: Render's free plan erases files on every restart, so the database needs the **Starter plan (about $7/month) plus a 1 GB disk (about $0.25/month)**.

1. **Put the code on GitHub.** Create a free account at github.com → **New repository** → name it `deva-medical-center` → choose **Private** → **Create**. On the new repository page click **uploading an existing file**, drag in everything from the unzipped `deva-medical-center-github` folder (all files and folders), then **Commit changes**.
2. **Create the site on Render.** Sign up at render.com with your GitHub account → **New → Blueprint** → pick the `deva-medical-center` repository → Render reads `render.yaml`. Type a strong **SUPERADMIN_PASSWORD** when asked → **Apply**. The first build takes 2–4 minutes.
3. **Open the site** at the `https://deva-medical-center…onrender.com` address Render shows. The staff portal is at `/admin`; sign in with `superadmin@devamc.com` and the password you typed.
4. **Your own domain (optional).** In Render → the service → **Settings → Custom Domains** add e.g. `www.devamc.com`, then add the DNS record Render shows at your domain provider. HTTPS is set up automatically.
5. **WhatsApp.** Use the Render (or your own domain) address in Meta as the webhook: `https://YOUR-ADDRESS/webhook/whatsapp` — see *Connect WhatsApp* below.

The database and uploaded photos/videos live on the Render disk (`/var/data`) and survive restarts and updates. The first start fills the database with Deva's information automatically. Updating the website later: upload the changed files to GitHub and Render redeploys by itself (the site is offline for about a minute during each update).

## Deploy elsewhere

Any Node host works (VPS, Render, Railway, Fly.io, a hospital server). Copy the whole folder (including `data/`) to the server. Keep `data/` (database) and `uploads/` (images) on persistent storage and back up the database daily.

```bash
# Docker
docker build -t deva-website .
docker run -d -p 3000:3000 -v deva-data:/app/data -v deva-uploads:/app/uploads --env-file .env deva-website
```

Put it behind HTTPS (Nginx/Caddy or your host's TLS) and set `NODE_ENV=production` so login cookies are secure-only.

## Project structure

```
server.js              Express app, auth routes, WhatsApp webhook
src/db.js              SQLite schema, settings, permissions, demo data
src/core.js            Availability engine, bookings, status changes, messages
src/bot.js             WhatsApp conversation flow
src/whatsapp.js        Meta Cloud API sender, signature check, message log
src/routes-public.js   Website API (site data, slots, booking, tracking)
src/routes-admin.js    Staff API (all management, reports, users, backup)
src/notify.js          Automatic WhatsApp confirmations and status updates
tools/export-sql.js    Export the database as SQL
data/                  hospital.db (database) and database.sql (SQL copy)
public/                index.html (website), admin.html (portal), report.html (print), img/, media/
start.bat / start.sh   One-click start
```

## Customising

Almost everything visible is editable in the portal (Website & clinic info). The booking confirmation and status messages support `{name} {ref} {service} {doctor} {date} {time} {status} {hospital} {phone} {address}`. Colours: Website & clinic info → Branding.
