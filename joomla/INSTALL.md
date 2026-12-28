# Installing the ISORA race desk in Joomla

`pkg_racedesk.zip` is one file to upload. It needs Joomla 5, PHP 8.1 or newer and MySQL or MariaDB. Tested on Joomla 5.4.10.

1. **Back up** the website's files and database first.
2. **Install.** In the administrator area, open System, Install, Extensions, and upload `pkg_racedesk.zip`. A newer version is uploaded the same way and keeps the data.
3. **Menu items.** In Menus, add an item of type ISORA Race Desk, Race desk, and choose the page it opens: Race schedule, Entry lists, Results, My entries or Race office. Leave out the Race office item, or limit who sees it, if you like: the page itself only works for people with permission.
4. **Who is in the race office.** Super Users always are. For others, open Components, ISORA Race Desk, Options, Permissions, and allow "Work in the race office" for a user group. They can see every competitor's contact details and fees.
5. **Accounts.** Competitors and crew use the website's own logins, and can create their own once you allow it. See below. While it is off, an administrator has to add each person.
6. **First visit.** Sign in on the website and open the race office. The clubs, the 2026 season and the hidden draft of 2027 load by themselves.

Components, ISORA Race Desk, shows which of these are still to do.

## Letting people create their own accounts

In Joomla: Users, Manage, Options, User Options.

| Setting | Value |
|---|---|
| Allow User Registration | Yes |
| New User Registration Group | Registered. It gives no race office access. |
| Send Password | No |
| New User Account Activation | Self. The person clicks a link in an email, so the website must be able to send email. On a test site that sends none, use None. |
| Captcha | A captcha plugin, set up first under System, Plugins. Without one, expect spam accounts. |
| Password Options, Minimum Length | 12 |

"Create an account" then appears on the race desk's sign-in page and brings people back there once they sign in. An invited crew member keeps their invitation if they use one browser throughout; otherwise they open the invitation link again.

After registering, Joomla shows the website's first published Login menu item, with that item's title. If it is meant for administrators, rename it or give members one of their own.

## PayPal

Off until keys are added. In Options, PayPal, choose test mode and paste the **Sandbox** client ID and secret from `https://developer.paypal.com`, Apps & Credentials. Test payments use a pretend buyer from Testing Tools, Sandbox Accounts, and are marked as tests. To take real money, change the mode and paste the **Live** keys. Never put the secret in an email, a chat or GitHub.

Refunds are made in PayPal. Afterwards press "Check with PayPal" beside the payment on the Fees page.

## Ratings from the published lists

Each race uses the rating on the published IRC or YTC list as it stands at the race's rating deadline, for the certificate the skipper declared. The rating a skipper types is only for information.

- The lists are read once a day, and again just after each rating deadline. If one cannot be read, it is tried again by itself and the race office is told.
- A certificate issued after the deadline date does not count. The boat keeps the one it had before.
- The boat's name and sail number both have to agree with the list. Boats with no match, or with two certificates of different ratings, are left for the race office.
- The race office can set a boat's rating for a race itself, with a reason. No later look-up changes that.
- The server needs to be able to reach `www.topyacht.com.au` and `docs.google.com`. Both addresses can be changed in Options, Rating lists.

Installing adds a scheduled task, "ISORA Race Desk: look up ratings", every 15 minutes, under System, Scheduled Tasks. Joomla runs its tasks when someone visits the website, or at fixed times if your web host's cron calls it (Scheduled Tasks, Options, Web Cron). Any open race desk page and the entries feed also set off a look-up that is due.

## Good to know

- **ISORA Race Office extension.** The race desk does not need `com_isorairc` and does not touch it. The two keep separate races and entries, so decide which one takes entries for a season.
- **Deleting a user** in Joomla also removes their contact details, crew places and crew lists here. Accepted entries and payments stay.
- **Uninstalling** leaves the tables, whose names contain `racedesk_`, so nothing is lost by accident. Installing again picks the data up.
- **Accepting entries automatically.** Off to begin with. Edit the season in the race office and choose: as soon as they are sent, or once the fees are paid. The server does it, so no race office page has to be open. Late entries, declined ones, and a boat or skipper already on file still wait for the race office.
- **Without PayPal** skippers see what they owe and the note written under Fees, "Say how to pay".
- **Keep a race office page open now and then.** What competitors send and the ratings looked up reach the public entry lists by themselves. Changes to seasons and races reach the public pages while a race office page is open.
- **Backups** hold names, phone numbers, some dates of birth and shore contacts, so treat them as personal data.

## If the web server has anti-flood protection

Some servers block a browser for a few seconds when it asks for the same address several times in a second (Apache's mod_evasive allows two by default). The race desk sends at most two requests a second, and waits out a block before trying again. The limit is counted for each internet address, so many people on one club Wi-Fi share it. If they see "The website is busy", ask the hosting company to raise the limit for one page.
