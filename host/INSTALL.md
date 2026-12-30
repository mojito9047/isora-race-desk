# Installing the ISORA Race Desk

It runs beside Joomla, in its own folder, and does not change Joomla. Allow about half an hour.

## What you need

- PHP 8.2 or newer with the PDO MySQL extension, the zip and xml (DOM) extensions for the YB fleet sheet, and the gd extension for the boats' pictures in the entry lists
- MySQL 5.7+ or MariaDB 10.3+
- An https address
- Hosting that lets PHP send email

## Steps

1. **Database.** In the hosting control panel, create an empty database and a user that can use it. Joomla's own database also works, because every table starts with `racedesk_`.
2. **Upload.** Put the whole `racedesk` folder in the website's top folder, so it answers at `https://isora.org/racedesk/`. Check that the hidden file `inc/.htaccess` went with it.
3. **Settings.** Copy `inc/config.sample.php` to `inc/config.php` and fill in the database details, the address, the sending email address and a set-up phrase of at least 12 characters.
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
- `https://isora.org/racedesk/#register`
- `https://isora.org/racedesk/#enter`
- `https://isora.org/racedesk/#finder`

To show a page inside the Joomla template, use an Iframe Wrapper menu item with the same address. It must be on the same domain.

Published data is also at `https://isora.org/racedesk/api.php?a=feed` as JSON, for modules or other sites. It holds no contact details.

## Entry fees through PayPal

Off until you add keys. Try it in PayPal's test mode first, where no real money moves.

1. Sign in at `https://developer.paypal.com` with ISORA's PayPal account.
2. Under Apps & Credentials, choose **Sandbox** and create an app, or open the default one. Copy its client ID and secret.
3. Put both in the `paypal` line of `inc/config.php` and leave `mode` as `sandbox`. An older `config.php` has no such line, so copy it from `inc/config.sample.php`. Never put the secret in an email, a chat or GitHub.
4. Send an entry and press Pay. Pay with a test buyer from the PayPal developer site, under Testing Tools, Sandbox Accounts. The payment shows on the Fees page, marked as a test.
5. To take real money, copy the keys from the **Live** side and change `mode` to `live`. Test payments then stop counting.

Then open Fees in the race office, at the website's public `https://` address, and press **Switch on notices from PayPal**. PayPal then tells the website about each payment, so one is collected even if the owner closes the page too soon, and held payments and refunds show by themselves. Press it again after changing to the **Live** keys. The website has to be open to the internet for this.

Refunds are made in PayPal. Without notices, afterwards press "Check with PayPal" beside the payment on the Fees page. The server must be allowed to open https connections to PayPal.

## Entries for another race office

Make a key under Race office, "Website links", and give it privately to the other office. `ENTRIES-FEED.md` in the source describes what its software receives.

## Ratings from the published lists

Each race uses the rating on the published IRC or YTC list as it stands at the race's rating deadline, for the certificate the owner declared. The rating an owner types is only for information.

- The lists are read once a day, and again just after each rating deadline. If one cannot be read, it is tried again by itself and the race office is told.
- A certificate issued after the deadline date does not count. The boat keeps the one it had before.
- The boat's name and sail number both have to agree with the list. Boats with no match, or with two certificates of different ratings, are left for the race office.
- The race office can set a boat's rating for a race itself, with a reason. No later look-up changes that.
- The server needs to be able to reach `www.topyacht.com.au` and `docs.google.com`. Both addresses can be changed with `ratings` in `inc/config.php`.

A look-up that is due is set off by any open page of the race desk and by the entries feed. To be sure of it when nobody visits, let your web host's cron read the entries feed every 15 minutes: `curl -H "X-Api-Key: …" "https://…/api.php?a=races&entries=1"`.

## Running it

- **Race office access.** The person first creates an ordinary account. Then open Accounts and choose "Add to race office".
- **Accepting entries automatically.** Off to begin with; set for each season. The server does it, with no page open. Late or declined entries, and a boat or owner already on file, wait for the race office.
- **Keep a race office page open now and then.** What competitors send and the ratings looked up reach the public entry lists by themselves. Changes to seasons and races reach the public pages while a race office page is open.
- **Crew.** Crew have their own accounts. An owner invites them under My entries, "Crew", by email or with a copied link, then confirms who is sailing in each race. Set when the lists are due, or switch them off, under Season and races, "Edit season". Emergency sheets hold personal details, so destroy printed copies after the race.
- **Race day.** Owners say whether they will start, then declare a finish or a retirement. The Race day page shows who is not accounted for. It never changes a result, and it does not replace radio or phone safety calls.
- **Backups.** Include the `racedesk_` tables in the hosting backup. They hold names, phone numbers, addresses, some dates of birth and shore contacts, so treat a backup as personal data.
- **Personal data.** Deleting an account removes the sign-in, what that person sent, their boats' crew lists and their contact details. Their name stays on other boats' lists for past races. Accepted entries and boats stay in the race office records until you delete them there, with the owner's name, their certificate choices and their signed start declarations but no contact details. Payments stay too.
- **Updating.** Replace every file except `inc/config.php`. The data is in the database.

The guides were written for the Joomla website. In this build there is no "Remember me": people are signed out when they close the browser.

If something fails, the reason is in the hosting account's PHP error log, on a line that starts "ISORA Race Desk".
