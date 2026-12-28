# Installing the ISORA Race Desk

It runs beside Joomla, in its own folder, and does not change Joomla. Allow about half an hour.

## What you need

- PHP 8.1 or newer with the PDO MySQL extension
- MySQL 5.7+ or MariaDB 10.3+
- An https address
- Hosting that lets PHP send email

## Steps

1. **Database.** In the hosting control panel, create an empty database and a user that can use it. Joomla's own database also works, because every table starts with `racedesk_`.
2. **Upload.** Put the whole `racedesk` folder in the website's top folder, so it answers at `https://isora.org/racedesk/`. Check that the hidden file `inc/.htaccess` went with it.
3. **Settings.** Copy `inc/config.sample.php` to `inc/config.php` and fill in the database details, the address, the sending email address and a long set-up phrase.
4. **First account.** Open the address. It asks for the set-up phrase, then creates your race office account and loads the starting data: clubs, the 2026 races, boats and results, and the hidden 2027 season.
5. **Close the door.** Set-up works only until the first race office account exists. Afterwards, change `setup_key` back to an empty string.
6. **Check the private folder.** Open `https://isora.org/racedesk/inc/seed.json`. It must be refused. If the file appears, the server ignores `.htaccess` (nginx does): block `/racedesk/inc/` in the server settings and delete `inc/seed.json`.
7. **Check email.** Create a competitor account with another address of yours. If no email arrives, look in junk, then ask the host about sending from PHP. Until it works, use Accounts, "Copy password link", and send the link yourself.
8. **Delete this file** from the server.

## Linking from Joomla

Add menu items of type URL. Race office, "Website links" lists every address:

- `https://isora.org/racedesk/#schedule`
- `https://isora.org/racedesk/#entries`
- `https://isora.org/racedesk/#results`
- `https://isora.org/racedesk/#enter`

To show a page inside the Joomla template, use an Iframe Wrapper menu item with the same address. It must be on the same domain.

Published data is also at `https://isora.org/racedesk/api.php?a=feed` as JSON, for modules or other sites. It holds no contact details.

## Running it

- **Race office access.** The person first creates an ordinary account. Then open Accounts and choose "Add to race office".
- **Keep a race office page open now and then.** Accepting entries, recording captured ratings and refreshing the public entry lists happen while a race office page is open. A rating is always the one on file at the deadline, even if the page is opened later. Competitors see their own changes at once.
- **Crew.** Crew have their own accounts. A skipper invites them under My entries, "Crew", by email or with a copied link, then confirms who is sailing in each race. Set when the lists are due, or switch them off, under Season and races, "Edit season". Emergency sheets hold personal details, so destroy printed copies after the race.
- **Backups.** Include the `racedesk_` tables in the hosting backup. They hold names, phone numbers, addresses, some dates of birth and shore contacts, so treat a backup as personal data.
- **Personal data.** Deleting an account removes the sign-in, what that person sent, their boats' crew lists and their contact details. Their name stays on other boats' lists for past races. Entries, skippers and boats already accepted stay in the race office records until you delete them there.
- **Updating.** Replace every file except `inc/config.php`. The data is in the database.

If something fails, the reason is in the hosting account's PHP error log, on a line that starts "ISORA Race Desk".
