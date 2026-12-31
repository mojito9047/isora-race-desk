# Installing the ISORA Race Desk in Joomla

You do not need to build anything. The race desk comes as one file, `pkg_racedesk.zip`, which Joomla installs like any other extension.

**You need:** Joomla 5, PHP 8.2 or newer, MySQL or MariaDB, and a Super User login for the website. Tested on Joomla 5.4.

**Try it on a test copy of the website first.** The releases are marked as pre-releases while the race desk is still under test.

## 1. Download a release

1. Open the [Releases page](https://github.com/mojito9047/isora-race-desk/releases).
2. Find the newest release at the top. Under **Assets**, click `pkg_racedesk.zip` to download it.
3. Leave the file as it is. Do not unzip it. Do not use the "Source code" downloads: those are for developers and Joomla cannot install them.

## 2. Install it for the first time

1. **Back up the website**, both its files and its database, with the tool you normally use, such as Akeeba Backup or your hosting control panel.
2. Sign in to the website's administrator area, at `/administrator`.
3. Open **System**, then under Install choose **Extensions**.
4. On the **Upload Package File** tab, drag `pkg_racedesk.zip` into the box, or browse for it.
5. Wait for the message that the installation was successful. Nothing shows on the public website yet.

## 3. Set it up

1. **Add the pages to a menu.** Open **Menus** and choose the menu to add to. Press **New**, then for Menu Item Type choose **ISORA Race Desk**, **Race desk**. Give it a title, choose the page it opens on the **Options** tab, and save. Repeat this for each page you want:

   | Page | Who it is for | Suggested access |
   |---|---|---|
   | Race schedule | Everyone | Public |
   | Entry lists | Everyone | Public |
   | Results | Everyone | Public |
   | Register | Visitors who have no account yet | Guest |
   | My entries | Owners and crew, once signed in | Registered |
   | Crew Match | Everyone | Public |
   | Race office | The race office | Special, or a level of your own |

   The Race office page only works for people with permission, whatever the menu shows.

   One menu item is enough if you prefer a single link: every page has the race desk's own menu across the top, which shows each person the pages they can use. On a phone the race desk fills the whole screen, with a link back to the website.

   The Register and sign-in pages are Joomla's own. People sign in on the website with their email address, or with a username if they have one, through the plugin **Authentication - ISORA Race Desk**. The administrator area still wants the username. People stay signed in on a phone when "Remember me" is ticked, for as long as Joomla's plugin **Authentication - Cookie** allows. That is 60 days unless you change it. The guides for owners and crew say 180, so open **System**, **Plugins**, **Authentication - Cookie** and set it to 180.
2. **Say who is in the race office.** Super Users always are. For anyone else, see "Giving someone race office access" below.
3. **Let people create accounts.** Owners and crew sign in with ordinary website accounts. See "Letting people create their own accounts" below. Until that is on, an administrator has to add each person under Users.
4. **Give the website's address.** Open **Components**, **ISORA Race Desk**, **Options**, **Website**, and type the address people use, such as `https://www.example.org`. The links in the race desk's emails begin with it. If `$live_site` is filled in, in the website's `configuration.php`, you can leave this empty. While both are empty, the race desk sends no emails.

   Joomla's own emails, for new accounts and lost passwords, do not use this setting. Ask your web host to make sure that the web server answers only to the website's own names, and not to any other name a request may give.
5. **Open the race office once.** Sign in on the public website as a Super User and open the Race office page. The clubs, the 2026 season and a hidden draft of the 2027 season load by themselves the first time.

**Components**, **ISORA Race Desk** in the administrator area shows whether the menu items, registration, the website's address, its email and PayPal are set up. It does not check steps 2 and 5.

### Giving someone race office access

People in the race office see every competitor's contact details and fees, so keep the group small. Ask everyone in it, and every Super User, to switch on two-step sign-in: on the website or in the administrator area they open their own profile and set up **Multi-factor Authentication** with an app on their phone. This does not make them Super Users, and does not let them into Joomla's administrator area.

Set the group up once:

1. Open **Users**, **Groups** and press **New**. Call the group "Race office", choose **Registered** as its parent, and save.
2. Open **Components**, **ISORA Race Desk**, **Options**, **Permissions**. Choose the "Race office" group, set "Work in the race office" to **Allowed**, and save.

Then, for each person:

1. They need a website account. They can register themselves, or you can add them under **Users**, **Manage**.
2. Open them in **Users**, **Manage**, tick "Race office" under **Assigned User Groups**, and save.
3. When they next open the race desk signed in, its own menu shows **Race office**.

If your website menu has its own Race office item, its access level decides who sees it there. The level Special leaves this group out. Under **Users**, **Access Levels**, make a level that holds "Race office" and "Super Users", and choose it for the menu item.

**To see who has access,** open **Users**, **Manage**, press **Filter Options** and choose the group "Race office". Do the same for "Super Users", and for any other group you have allowed.

**To take access away,** open the person and untick "Race office". Their account, boats and entries stay as they are. A Super User keeps access until they are taken out of "Super Users" too.

## 4. Check that it worked

- **Version:** it is in small print at the bottom of every race desk page. Or, in the administrator area open **System**, then under Manage choose **Extensions**, and search for "race desk". The package, the component and the three plugins should all show the version you downloaded, and be enabled.
- **Public pages:** sign out, or use a private browser window, and open the Race schedule page. It should show the schedule in the website's own design.
- **Race office:** sign in as a Super User and open the Race office page. It should show an Overview with a "To do" list.
- **Guides:** on the Register page, each choice links to a guide. The Race office has a Guide page for organizers.

If a page stays empty or shows an error, see "If something goes wrong" at the end.

## Updating to a newer release

1. Back up the website.
2. Download the newer `pkg_racedesk.zip` from the Releases page.
3. Install it exactly as in step 2. Do not uninstall the old version first.
4. If the website caches its pages, clear the cache: **System**, **Clear Cache**, select all, **Delete**.
5. Check the version as in step 4.

An update keeps all the data, the menu items, the permissions and the options.

**From a version before 0.25.3:** give the website's address, as in step 4 of "Set it up". The race desk sends no emails until then, unless `$live_site` is filled in, in `configuration.php`.

## Letting people create their own accounts

In Joomla: Users, Manage, Options, User Options.

| Setting | Value |
|---|---|
| Allow User Registration | Yes |
| New User Registration Group | Registered. It gives no race office access. |
| Send Password | No |
| New User Account Activation | Self. (Joomla itself starts with Administrator, where somebody has to approve each account.) The person clicks a link in an email, so the website must be able to send email. See "Sending email" below. On a test site that sends none, use None. |
| Captcha | A captcha plugin, set up first under System, Plugins. Without one, expect spam accounts. |
| Password Options, Minimum Length | 12 |

"Create an account" then appears on the race desk's sign-in page and brings people back there once they sign in. An invited crew member keeps their invitation if they use one browser throughout; otherwise they open the invitation link again.

After registering, Joomla shows the website's first published Login menu item, with that item's title. If it is meant for administrators, rename it or give members one of their own.

## Sending email

The race desk sends its emails with Joomla's own mail settings: crew invitations, Crew Match messages, the owner's confirmation after entering races, a message to the owner when crew drop out, messages to crew about the crew list, and yearly reminders if they are switched on. Joomla uses the same settings for new accounts and lost passwords. If the website already sends email that arrives, change nothing and only do steps 3 to 5.

1. At your web host, make a mailbox just for the website, on the website's own domain. Note its address, its password, and the outgoing (SMTP) mail server with its port and security.
2. In the administrator area open **System**, **Global Configuration**, the **Server** tab, and find **Mail**:

   | Setting | Value |
   |---|---|
   | Send Mail | Yes |
   | From Email | The mailbox's address |
   | From Name | The name people should see, such as the association's |
   | Reply To Email | An address somebody reads, if that is not the mailbox |
   | Mailer | SMTP |
   | SMTP Host | The outgoing mail server, from your web host |
   | SMTP Security and SMTP Port | Usually SSL/TLS with 465, or STARTTLS with 587 |
   | SMTP Authentication | Yes |
   | SMTP Username | Usually the mailbox's whole address |
   | SMTP Password | The mailbox's password. Type it here only, never in an email or a chat. |

3. Press **Save**, then **Send Test Mail**. The message should say the email went using SMTP. If it says "PHP Mail as fallback", the mailbox settings are wrong. Joomla sends the test to the From Email address, so look for it in that mailbox. This does not show whether other mail providers accept your email.
4. Send a real one to an outside address too: invite yourself as crew with a Gmail or Outlook address. Look in the junk folder as well.
5. If volunteers want to know about new entries, open **Submissions** in the race office and put their addresses under **Copies of entry emails**.

If the emails do not arrive:

- **None of the race desk's own emails go, but Joomla's do:** give the website's address, step 4 of "Set it up".
- **"Test mail could not be sent":** check the server, port, security, username and password with your web host.
- **They land in junk, or are refused:** ask whoever manages the domain whether its SPF record covers the mail server. A server on an ordinary broadband line is often refused when it sends by itself, so use a mailbox.
- **AcyMailing** has a plugin, "Override Joomla emails". While it is on, AcyMailing sends the emails with its own settings.

While Send Mail is off, or the website's address is not given, owners get a link to copy when they invite crew, and nobody gets a confirmation of their entry. Nor do owners and crew managers hear by email that somebody has dropped out, or crew that they are on a crew list.

**On a test copy of the website, keep Send Mail off** unless you have made sure that real members cannot be emailed. The copy holds their accounts.

## PayPal

Off until keys are added. In Options, PayPal, choose test mode and paste the **Sandbox** client ID and secret from `https://developer.paypal.com`, Apps & Credentials. Test payments use a pretend buyer from Testing Tools, Sandbox Accounts, and are marked as tests. To take real money, change the mode and paste the **Live** keys. Never put the secret in an email, a chat or GitHub.

Then open Fees in the race office, at the website's public `https://` address, and press **Switch on notices from PayPal**. PayPal then tells the website about each payment, so one is collected even if the owner closes the page too soon, and held payments and refunds show by themselves. Press it again after changing to the **Live** keys. The website has to be open to the internet for this.

If a payment stays at "Clearing", the Fees page says what PayPal is waiting for, after pressing "Check with PayPal" beside it. Fees are in the season's currency, usually euros. A business account that holds no money in that currency may have to accept the payment first. In test mode that is the pretend business account, at `https://www.sandbox.paypal.com`.

Refunds are made in PayPal. Without notices, afterwards press "Check with PayPal" beside the payment on the Fees page.

## Ratings from the published lists

Each race uses the rating on the published IRC or YTC list as it stands at the race's rating deadline, for the certificate the owner declared. The rating an owner types is only for information.

- The lists are read once a day, and again just after each rating deadline. If one cannot be read, it is tried again by itself and the race office is told.
- A certificate issued after the deadline date does not count. The boat keeps the one it had before.
- The boat's name and sail number both have to agree with the list. Boats with no match, or with two certificates of different ratings, are left for the race office.
- The race office can set a boat's rating for a race itself, with a reason. No later look-up changes that.
- The server needs to be able to reach `www.topyacht.com.au` and `docs.google.com`. Both addresses can be changed in Options, Rating lists.

Installing adds a scheduled task, "ISORA Race Desk: look up ratings", every 15 minutes, under System, Scheduled Tasks. Joomla runs its tasks when someone visits the website, or at fixed times if your web host's cron calls it (Scheduled Tasks, Options, Web Cron). Any open race desk page, the entries feed and the YB fleet sheet also set off a look-up that is due.

## Good to know

- **ISORA Race Office extension.** The race desk does not need `com_isorairc` and does not touch it. The two keep separate races and entries, so decide which one takes entries for a season.
- **Deleting a user** in Joomla also removes their contact details, crew places, crew lists, race day records and Crew Match listings here. Accepted entries stay, with the owner's name, their certificate choices and their signed start declarations. So do payments.
- **Uninstalling** leaves the tables, whose names contain `racedesk_`, so nothing is lost by accident. Installing again picks the data up.
- **Accepting entries automatically.** Off to begin with. Edit the season in the race office and choose: as soon as they are sent, or once the fees are paid. The server does it, so no race office page has to be open. Late entries, declined ones, and a boat or owner already on file still wait for the race office.
- **Without PayPal** owners see what they owe and the note written under Fees, "Say how to pay".
- **Keep a race office page open now and then.** What competitors send and the ratings looked up reach the public entry lists by themselves. Changes to seasons and races reach the public pages while a race office page is open.
- **Backups** hold names, phone numbers, some dates of birth and shore contacts, so treat them as personal data.

## If the web server has anti-flood protection

Some servers block a browser for a few seconds when it asks for the same address several times in a second (Apache's mod_evasive allows two by default). The race desk sends at most two requests a second, and waits out a block before trying again. The limit is counted for each internet address, so many people on one club Wi-Fi share it. If they see "The website is busy", ask the hosting company to raise the limit for one page.

## If something goes wrong

- **"The file could not be installed" or an unzip error:** check that you downloaded `pkg_racedesk.zip` from Assets and not "Source code", and that the web server allows uploads of at least 1 MB.
- **The page is empty:** open the browser's developer tools and look at the Console for an error, and check that the menu item's type is ISORA Race Desk, Race desk.
- **"The website is busy":** see the section on anti-flood protection above.
- **The entry lists show no pictures of the boats:** the web server's PHP needs the gd extension. A photo added before then has to be added again.
- **The fleet sheet will not download:** the web server's PHP needs the zip and xml (DOM) extensions.
- **To go back:** restore the backup you took before installing. Uninstalling the extension alone leaves the race desk's data in place.
- The reason for a server error is in the web server's PHP error log, on a line that starts "ISORA Race Desk".
