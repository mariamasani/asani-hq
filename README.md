# Aṣani HQ

The operating system for running Aṣani: Home, Brand & Marketing, Commerce, Products, Planner and Finance, with universal search, notifications, people, teams, role permissions and a locked activity log.

It runs entirely on Cloudflare:

| Piece | Cloudflare product | Cost at your size |
|---|---|---|
| The website + API | Pages (with Functions) | Free |
| The database | D1 | Free tier |
| CPSRs, PIFs, uploads | R2 | Free up to 10 GB |

**Home.** Laid out like a page. A masthead with the date and a greeting. Then one band: a square globe of today's real Shopify orders (pearl and blush by day, plum and rose at night, hover a pink ping for the country, orders and revenue) beside Business performance, which shows revenue yesterday, this week and this month, each against its comparison period, with a this-month vs last-month chart. Below that, **Your widgets** in a grid: the Priority inbox (two columns wide; unread email from your favourite people, starred, or marked Important by Gmail; click one to open it), Today's agenda, Today's tasks (overdue and due today, with a quick add), Monthly target, Stock watch, Launches and campaigns, and Daily inspiration (two columns wide). They're the phone's widgets, with the same colours; **Customise** shows, hides and reorders them, and the desktop keeps its own layout. Each figure appears once.
- **On a phone** Home puts actionable information first: a small globe (144px) beside today's revenue and orders, then yesterday, this week and this month in one compact row (the chart is on Sales), then **Your widgets**: Priority inbox (pale pink), Today's agenda (a Monday-to-Sunday strip with today in pink and a dot on busy days; below a line, everything on the day: overdue and due tasks, the calendar, deadlines and launches; tap another day to see it), Stock watch (products at or below their reorder point), Monthly target (a bar filling up with this month's Shopify revenue against a target, a small mark showing where an even pace would be today set on Home by anyone who can edit Commerce, with whether it's on pace; changes are audited) and Daily inspiration (baby blue; the quote of the day, "Another" for the next). Today's tasks and Launches and campaigns start hidden on a phone and can be turned on. **Customise** shows, hides and reorders them; the layout is kept with your profile, separately from the desktop's. Every other page has a home button at the top on a phone, beside the menu button, that takes you straight back here.
- The land outline comes from Natural Earth via `scripts/globe-data.mjs`, which writes `shared/globe-data.ts`.

**Getting around.** Home is the one dashboard, with today's date and a live clock (hh:mm:ss) at the top. Page names have no coloured dots after them, and the sidebar shows just the logo (no "Headquarters" under it); folded to icons, it shows the favicon instead. The other sections (Brand & Marketing, Commerce, Products, Planner, Finance) have no page of their own: clicking one in the sidebar opens or closes its menu, one section at a time, and the section you're in stays open with your page highlighted. A bare section address such as `/planner` opens its first page (Planner > Calendar; the old Today address opens the calendar too), so old links and bookmarks still work. With the sidebar folded to icons, clicking a section goes straight to its first page.

Nothing is ever faked. Until Shopify, Klaviyo or Google Calendar are connected, those panels say so and link to Settings > Integrations. Everything else (planner, content, campaigns, products, product documents, costing, expenses) works from day one.

---

## 1. One-time setup (about 20 minutes)

You need: a Cloudflare account, and Node.js 20 or newer on your computer (nodejs.org, the LTS download).

Open Terminal in this folder, then run:

```bash
npm install
npx wrangler login                       # opens Cloudflare in your browser
npx wrangler d1 create asani-house       # creates the database
```

The last command prints a `database_id`. Open `wrangler.toml` and paste it in place of `REPLACE_WITH_YOUR_D1_ID`.

```bash
npx wrangler r2 bucket create asani-house-files   # file storage (turn on R2 in the dashboard first if it asks)
npm run db:migrate                                # builds the tables (runs every file in migrations/)
npm run deploy                                    # first time it asks for a project name: use asani-house
```

Now tell it who the first super admin is (use your own email):

```bash
npx wrangler pages secret put SETUP_EMAIL --project-name asani-house
npm run deploy
```

Open `https://asani-house.pages.dev/setup` (Cloudflare shows your exact address after deploying), create your account, and you're in. The setup page locks itself once the first account exists.

**Your own domain:** Cloudflare dashboard > Workers & Pages > asani-house > Custom domains > add `admin.yourdomain.com`.

**Extra lock on the door (recommended):** Cloudflare Zero Trust > Access > add an application for your admin domain, allowing only your team's emails. It's free for up to 50 people, and it means nobody even reaches the sign-in page unless they're on the list.

---

## 2. Connecting your apps

A Super Admin connects each app in **Settings > Integrations > Connect**: paste the keys, press **Save and test**. No Cloudflare dashboard or deploy needed. Each app's step-by-step is shown right there, and repeated below.

Keys are encrypted before they're stored, and the full key is never shown again (only its last 4 characters). The encryption key lives in file storage, apart from the database, so a database backup on its own can't reveal them. For extra control you can set a Cloudflare secret called `APP_SECRET` before saving any keys, and it's used instead.

Keys set the old way, as Cloudflare secrets with the names below, still work. Anything saved in Settings takes over from them.

### Google (sign-in + Google Calendar)
1. Go to console.cloud.google.com and create a project called "Aṣani HQ".
2. APIs & Services > Library > turn on **Google Calendar API**.
3. OAuth consent screen: choose External, app name Aṣani HQ, add the scope `.../auth/calendar.events` (read, create, edit, move and delete events and reply to invitations; nothing more is needed for the Planner).
   - If you use Google Workspace for aṣani email, choose **Internal** instead and skip the next point.
   - Click **Publish app** (move it out of Testing). In Testing mode Google signs people out of the calendar every 7 days. You'll see an "unverified app" screen once per person; that's fine for an internal tool.
4. Credentials > Create credentials > OAuth client ID > Web application.
   - Authorised redirect URI: `https://YOUR-ADMIN-ADDRESS/api/auth/google/callback`
5. In Aṣani HQ: Settings > Integrations > Google > Connect, and paste the client ID and secret. (The redirect address to give Google is shown there too.)

Only invited people can sign in with Google. Anyone else is turned away and the attempt is logged.

### Inbox (your Gmail)
The **Inbox** sits in the main menu, just under Home. Each person sees only their own Gmail, read live, and every role can read and send from their own: Google keeps the only copy of every email, and nothing is copied into Aṣani HQ apart from your tags, your tag rules and the list of people you email with.

**To turn it on:**
1. Use the same Google Cloud project as above: APIs & Services > Library > turn on **Gmail API**.
2. Add the scope `.../auth/gmail.modify` to the OAuth consent screen. It covers reading, starring, marking read, sending and moving to the Bin; nothing else is needed.
   - Gmail scopes are "restricted". With **Internal** (Google Workspace) there's nothing more to do. An External app has to stay in Testing with you added as a test user, because publishing it would mean a Google security review.
3. Open **Inbox** and press **Connect Gmail**. Your calendar stays connected.

**What it does:**
- **Mailboxes.** Your main address and your "Send mail as" aliases (such as hello@) are found in Gmail and listed separately. Mail sent to an alias shows in that alias's mailbox. **Main** has everything else in your inbox: anything written to you directly, plus newsletters, Bcc and anything else not addressed to an alias. Only mail written purely to an alias stays out of Main; a conversation that involved both (say a customer wrote to hello@ and copied you, or carried on with you directly) shows in both. Main is worked out per conversation, not with a "minus hello@" Gmail search, which dropped such conversations. **All** shows everything. You can rename them or add an alias by hand under **Tags & mailboxes**.
- **Opening.** The Inbox opens on your main mailbox (Mariam). **All** shows every mailbox together.
- **Views.** **Inbox** has every email you've received, wherever Gmail has put it: starred emails Gmail has moved out of its own inbox, archived ones and ones under a label (only Spam and Deleted are left out). Conversations made only of things you sent are in Sent. The Inbox sends Gmail no search words at all (nothing for Gmail to read differently, such as a minus, which Gmail applies to whole conversations); mail made only of things you sent is sorted out by the app. Then Sent, **Drafts**, All mail and **Deleted** (Gmail's Bin). There is no Favourites list any more.
- **Favourite people and top priority.** Star an email (in the list or when reading it) to make the people who wrote it favourites; it stars it in Gmail too. In **Contacts**, the star beside a person does the same. Everyone in a conversation you had already starred in Gmail became a favourite the first time the Inbox opened. An **unread** email from a favourite sits at the top of the Inbox, highlighted pink with a **Top priority** pill, however long ago it arrived: the app looks for those separately, so none is missed. Once you've read it, it takes its usual place by date. Un-starring stops someone being a favourite.
Search uses Gmail's own search.
- **Automatic tags,** worked out each time you look, never guessed:
  - Anyone whose email is on a supplier in Products > Manufacturers (or who shares that supplier's company domain) is tagged **Manufacturer**, **Packaging** or **Supplier** by the supplier's type. Public mail services like gmail.com don't count.
  - Contacts in Influencer & PR are tagged **Influencer** or **PR**.
  - **Customer** is tagged only when an email uses one of its words: order, delivery, delivered, parcel, tracking, shipping, refund, return, exchange, damaged, wrong item, missing item, cancel my, discount code, my purchase, checkout, out of stock, restock, back in stock. Words match whole words in the subject or the opening lines of the first email ("order" doesn't match "border"), and people in your records are never tagged Customer. Change the words under **Tags & mailboxes**, or clear them to stop tagging customers.
  - Your own tags (for example **Designer**) match email addresses, domains or words. Make them under **Tags & mailboxes**.
  - The settings wheel beside the search opens **Tags & mailboxes**. Each tag is folded down to its name and colour; open it to change its addresses, domains and words, or to pick its colour from pastel pinks, lilacs, peach, blue, green and yellow (tags from your records too).
  - Tags show as pills in soft pastels: **Customer** is Aṣani's petal pink, and the usual tags (Manufacturer, Supplier, Packaging, PR, Influencer, Agency, Designer) each have their own lilac, peach, rose or pink. On any email, **+ Tag** opens a drop-down of your tags; type to narrow it down, or to make a new one (Enter picks). A tag's × takes it off.
  - In the sidebar, **Tags** folds away (and stays folded), and you can drag tags into the order you want, or move the selected one with Alt+↑/↓. The order is kept.
  - On any email you can add or remove a tag by hand. When you add one, you're offered "Tag every email from @theirdomain.com as Designer?" to make it a rule.
  - Picking a tag searches all your mail, not just the current page.
- **Contacts.** Everyone you email with, plus the suppliers and creators in your records, with their tags and when you last emailed. Clicking someone shows your emails with them, and **Record** opens their supplier or creator record.
- **Reading.** An email opens beside the list (on a phone, on its own screen). A conversation reads as in Gmail: earlier emails are folded at the top, a long middle stretch is folded behind a count (tap it to show them), and the newest email is open at the bottom. Each email shows only its own words; the earlier emails quoted underneath appear after **View entire message**.
- **On a phone.** The tab bar shows just the mailboxes (All, Mariam, Aṣani) and an arrow that opens the views, Contacts and tags. On iPhone and iPad, tapping Reply (or any text box) doesn't zoom the page in, and text keeps its usual size; pinching to zoom still works. Its HTML is shown in a locked-down frame where no scripts can run, pictures from other sites stay hidden until you press **Show pictures** (they can tell a sender you opened the email), each open email has its own reply arrow (Reply, Reply all, Forward, answering that email, with the reply opening under it); an email never scrolls inside itself (wide tables fit the screen, fixed-width newsletters shrink to fit); the composer is a form with autofill off, so iPhone doesn't offer your own contact card; attachments open inside the app (pictures, PDFs, video and sound shown; Word, Excel, PowerPoint, CSV and text files previewed on the device itself, so they're never sent to Microsoft or Google; older .doc/.xls/.ppt files can only be saved or shared; with a close button and **Save or share** for the phone's own options such as Photos, Files or Instagram; other files offer the same button or a download), and the supplier or creator it's from is linked. Opening an email marks it read in Gmail.
- **New mail notifications.** New unread emails from the last three days (not Promotions or Social) show in the bell on every page, checked every minute: a note pops up on screen, and pressing one opens the email. In the bell, **Also alert me on this computer** turns on desktop alerts too. Each new message alerts once; reading it removes it. Turn it off under Settings > Profile > Notifications ("New email arrives").
- **Keeping up to date (the regular sync).** There's no copy to fall behind: every list comes straight from Gmail. While the Inbox is open it asks Gmail every minute, and whenever you come back to the tab, whether anything has changed (one small request to Gmail's change counter). If something has, the list you're on and the open email reload by themselves, and other lists load fresh when you go to them. "Updated 14:03" by the list shows the last check; the ↻ button checks now.
- **No missing emails.** Gmail turns away too many requests at once, so emails are read five at a time, and a request Gmail turns away (or a Gmail hiccup) is tried again up to three times. If Gmail still won't give an email, the list says how many couldn't be loaded and offers **Try again**, rather than leaving a silent gap. The list shows 20 threads at a time; **Load more** at the bottom fetches older ones.
- **Speed.** Lists and emails you've opened are kept while the Inbox is open, so going back is instant (and refreshed behind the scenes). An email loads as you rest the pointer on it, without being marked read, and the other mailboxes load quietly once the first list is in. On the server, Gmail's address list is kept for 10 minutes and the list of people you email with is updated after the page has answered.
- **Writing:**
  - **Write** starts a new email. At the top of an open email, under its subject, **Reply**, **Reply all** (shown when others were on it) and **Forward** open a reply box above the messages, and in Contacts **Email** writes to that person.
  - **From** is any of your Gmail "Send mail as" addresses. A reply goes from the address the email came to, so customers who wrote to hello@ hear back from hello@.
  - **To**, **Cc** and **Bcc** take people as chips: type part of a name to pick from your contacts, or type an address and press Enter or a comma.
  - The message has the same formatting toolbar as notes (bold, italic, bulleted and numbered lists; Ctrl/Cmd+B and I), and links become clickable.
  - Attach files with the paperclip, or drag them from your computer onto the email you're writing (new, reply or forward): the box shows **Drop to attach**, and a file dropped just outside it isn't opened over the app (up to 24 MB in all, Gmail's limit). A forward carries the original email's attachments too.
  - **Drafts.** What you write is saved to Gmail's own Drafts about two seconds after you stop typing (and again when you close the box), so it's in Gmail on every device too; **Draft saved** shows beside Discard. A draft keeps its people, subject, words, attachments and which email it answers. **Drafts** in the sidebar lists them, marked *Draft*: click a new email's draft to carry on in the writing panel, or a reply's to open its conversation with the reply ready. A reply draft (started here or in Gmail) also shows as a card at the top of its conversation with **Continue**. **Send** sends that draft, so it leaves Drafts; **Discard** (or the bin on a draft in the list) moves it to Deleted, kept for 30 days, never deleted for good. Anyone whose role can write from the Inbox can keep drafts.
  - Your Gmail signature for that address is added. Replies quote the earlier email underneath and stay in the same Gmail thread, with the right Re: subject.
  - Everything is sent through Gmail, so it sits in your Sent mail, here and in Gmail. Ctrl/Cmd+Enter sends.
  - Unsent writing is kept on the device until you send or discard it, so closing the email by mistake loses nothing.
  - The activity log notes who you emailed and the subject, never what you wrote.
- **Deleting.** Rest the pointer on an email in the list and a bin appears; or use **Delete** at the top of an open email. It moves to **Deleted** (Gmail's Bin), where **Restore** puts it back. Gmail removes it for good after 30 days; Aṣani HQ never deletes anything for good itself, and never archives. The activity log notes the subject of what was deleted or restored.
- The ↗ button opens the thread in Gmail.

### Planner
Three pages: **Calendar**, **Tasks** and **Projects**. Today now lives inside the calendar.

- **Calendar** is the hub: Google Calendar meetings, tasks with due dates, project deadlines and milestones, Instagram posts, campaigns, email/SMS sends and launches together, in Day, Week, Month or Agenda view. The rail beside it holds a small month to jump around, **Today** (one list in time order: all-day items, late tasks and tasks with no time first, then meetings, posts and tasks by the clock, each a card of its own; the next meeting is the blue card with a countdown and Join, in its place; tick tasks off; a task typed into its box is due that day), **To schedule** (open tasks without a date, drag them onto the calendar) and layer toggles; categories, search and "Only mine" filter the view. Keyboard: T today, D/W/M/A views, ← → or J/K to move, / search, N new event. On a phone the big calendar is left out: tap a date in the small month and the Today card shows that day instead (no pop-up), with **Back to today** to return. There, the day is one list in time order: all-day items, late tasks and tasks with no time first, then meetings, posts and tasks with a time, earliest first. Each is a card of its own, with its time, a colour bar, what it is (meeting, post, milestone, task due at…) and a Join button for video calls; the next meeting is the blue card with a countdown, in its place in the list rather than pinned to the top. A task typed into the box is due on the day shown (today, unless you've picked another date); the same goes for Today's tasks on Home.
- **Google Calendar, both ways.** Clicking a meeting opens it inside Aṣani HQ: time, description, guests and their replies, location with a map link, the meeting link (a big **Join** button for Meet, Zoom, Teams, Webex or Whereby), Drive attachments, reminders and private notes. Reply Yes/Maybe/No, edit, delete or create events (guests, Google Meet, reminders, repeats, Drive attachments) without leaving the app. Drag a meeting to another day or time (15-minute steps) or stretch its end; the change is written straight to Google. Events are read live from Google each time (refreshed every minute while the page is open), so there is no second copy to drift and nothing is duplicated; changes made in Google show up here too. Guests are emailed when guests, time, title or location change, not for notes or reminders. Private notes are saved on the Google event itself, visible only in your calendar.
- **What Google allows:** the primary calendar is shown; only the organiser (or guests the organiser lets edit) can change an event, so on someone else's meeting you can reply, add notes and change your reminders; changing one occurrence of a repeating meeting changes only that occurrence; attachments must be Google Drive links (Google doesn't take uploads through the calendar). If someone connected before Aṣani HQ asked for write access, the calendar says it is read-only and offers to reconnect.
- **Tasks**: a compact list grouped Overdue / Today / Tomorrow / This week / Later / No date, or a Board by status. Priorities, due dates, statuses, categories, projects, notes, subtasks (open in place) and repeats (daily, weekdays, weekly, fortnightly, monthly, yearly: ticking one off adds the next, once). Search and filters, and a day strip you can drop tasks on to schedule them; or drag them onto the calendar. The strip starts at today: ‹ › step a week back or forward, and tapping a day shows only the tasks due that day (tap it again, or Show every day, to see them all).
- **Projects** hold related tasks, a deadline and milestones, with a progress ring. Opening one shows its timeline, tasks (add them in place), milestones (dated ones appear on the calendar and can be dragged there) and what's coming up.

### Shopify (sales, orders, stock)
Since January 2026 new Shopify apps are made in the **Dev Dashboard**:
1. Shopify admin > Settings > Apps > Develop apps > **Build apps in Dev Dashboard**.
2. Create an app, give it Admin API access scopes `read_orders`, `read_products`, `read_inventory`, and install it on your store.
3. Copy the Client ID and Client secret from the app's settings.
4. In Aṣani HQ: Settings > Integrations > Shopify > Connect, and paste the store address (e.g. `asani.myshopify.com`), Client ID and Client secret.

If you already have an older custom app with an `shpat_` token, you can set `SHOPIFY_ADMIN_TOKEN` instead.
Shopify only shares the last 60 days of orders unless the app also has `read_all_orders`, so the "year to date" and "12 months" views need that scope.

### Meta Ads (optional, read-only)
1. In Meta Business Settings > Users > System users, add a system user, give it the ad account, and generate a token with the `ads_read` permission.
2. Settings > Integrations > Meta Ads: paste the ad account ID (the digits after `act_`) and the token, then **Test**.
Aṣani HQ only reads spend, impressions, clicks, purchases and purchase value for the ad campaigns you link; it never creates or changes ads.

### Klaviyo (email + SMS performance)
1. Klaviyo > Settings > API keys > Create private API key.
2. Give it read access to Campaigns, Flows and Metrics.
3. In Aṣani HQ: Settings > Integrations > Klaviyo > Connect, and paste the key.

Klaviyo limits reporting calls, so numbers refresh every 3 hours (or press refresh).

**Email & SMS.** Brand & Marketing > Email & SMS has two views:
- **Performance**: pick 7 days, 30 days, 90 days, this month, last month or a custom range (up to a year); every figure on the page follows it. Six headline cards (email and SMS revenue, campaign revenue, flow revenue, messages sent, email open rate, click rate), each with its change on the previous period of the same length and a small trend line. Then revenue over time (campaigns and flows stacked), email versus SMS, open and click rates by campaign, revenue by campaign, a sortable campaigns table (name, email or SMS, date sent, recipients, open rate, click rate, revenue, status; click a row for its full results) and the automated flows, with the top earners and any that need attention marked. All figures come from Klaviyo's reporting API. Revenue is Klaviyo's own attribution to your Placed Order metric. If Klaviyo won't return a figure (for example a conversion metric it rejects), that figure reads "Not available" and a note at the top says which one and why; it is never shown as 0 or swapped for another metric. SMS has no open rate, so it reads "n/a for SMS". Klaviyo's reporting API reports each campaign and flow per message (it requires grouping by `campaign_message_id` and `flow_message_id`), so a campaign's messages, such as A/B versions, and a flow's emails are added up here. Campaigns and flows load independently: if Klaviyo can't return one, the other still shows and a note says why. A new account with nothing sent shows 0 sent and £0 revenue (or "Not available" for revenue until a Placed Order metric exists in Klaviyo) rather than errors. Ranges over six months are compared with nothing, because Klaviyo reports on at most a year at a time. Revenue is attributed to a "Placed Order" metric. An account can have several (Shopify's, and others from an API or app); Shopify's is tried first, and if Klaviyo won't report revenue against one ("does not support querying for values data"), the next is tried and the refusal is remembered for a day so no report requests are wasted on it. If none works, everything except revenue still shows, with one note. Report requests go one at a time, because Klaviyo allows only about one a second, and a short "retry after" from Klaviyo is waited out.
- Hover over (or tab to) any open or click rate, in the headline cards, the campaigns table or the flows, to see how many people received it and how many opened or clicked. These are Klaviyo's own unique counts; one it doesn't give reads "not available".
- **Send plan**: opens on a calendar like Content Studio's (month, two weeks or a week; email in blue, SMS in pink, each card showing its stage). Drag a send to another day to move it, double-click a day to plan one there, and click a send to open it. Sends without a date are listed underneath. Table and Board are one click away, and the choice is remembered. Each send can carry its **Creative** (paste the Figma link, or upload the file). Campaigns are still built and sent in Klaviyo.

### Google Drive
Drive needs no keys. Paste a Drive, Docs, Sheets, Slides, Figma or Canva link anywhere in Aṣani HQ and it previews inline (the person viewing must have access in Drive). A full Drive API connection was left out on purpose: Google classes Drive read access as a "restricted" scope that needs a paid security assessment, which isn't worth it while links do the job.

### Instagram (followers, reach, insights; read-only)
Content Studio's Overview and Reporting tabs and the feed preview use Meta's official Instagram API. Without the insights permission, followers, posts, likes and comments still sync; reach, views, saves, profile visits and audience show as "Not available" with the reason, and Settings and Content Studio say the permission is missing. After adding it, press Reconnect (the configuration ID stays the same). Aṣani HQ only asks to read the profile and insights; it never publishes or schedules anything.
1. The Instagram account must be a **Business or Creator** account (Instagram app > Settings > Account type and tools).
2. In developers.facebook.com, open the app's Instagram use case. Meta apps created from late 2026 only offer **API setup with Unified login** (Facebook Login for Business). Older apps may still have **API setup with Instagram login**.
3. **Unified login (new apps):** first, under Use cases > your Instagram use case > Customise > Permissions and features, press **Add** next to `instagram_manage_insights` (it then shows Ready for testing). Then under Facebook Login for Business > Configurations, create a configuration (or **Edit** your existing one: the insights permission may only be offered there, not in the Unified login tab's permission editor) with a **System-user access token** that never expires, your business portfolio, the Instagram account, and only the read permissions `instagram_basic` and `instagram_manage_insights`. Copy its **Configuration ID**. Under Facebook Login for Business > Settings, add the redirect address shown in **Settings > Integrations > Instagram** (`https://<your site>/api/instagram/callback`) to Valid OAuth redirect URIs. In Settings > Integrations > Instagram, paste the **App ID** and **App secret** (App settings > Basic) and the **Configuration ID**.
4. **Instagram login (older apps):** add the redirect address under "Set up Instagram business login", then paste the **Instagram app ID** and **Instagram app secret** from that page and leave Configuration ID empty. (Using the Meta App ID here makes Instagram reply "Invalid platform app".)
5. Save, press **Connect Instagram** and sign in (Super Admin only). While the app is in development mode, the person connecting needs a role on the app.

A sync runs in the background when someone opens Content Studio and the last one is over 6 hours old, or on demand with **Sync now**. It stores a daily snapshot (follower total plus that day's reach, views, interactions and so on) and each post's insights, so history builds up over time. Instagram doesn't give past follower totals, so the follower line starts on the day it's connected; up to 30 days of daily insights are filled in. Numbers Instagram doesn't provide for the account show as "Not available", never as zero. Disconnecting keeps the history. The optional migration `migrations/0003_instagram.sql` creates the two history tables; the app also creates them on first use.

**Content Studio.** Brand & Marketing > Content Studio has five tabs:
- **Overview**, the daily command centre: followers, shares and saves over the last 30 days with Instagram's figures, posts published from the planner, this week's planned, scheduled and published posts, what's coming up, the top three posts (shares first, then saves, comments, likes) and up to three content insights drawn only from real figures.
- **Calendar**: the planner, Calendar or List view, with the Instagram feed preview beside it. The preview is the original widget (`feed/app.html`, served at `/feed/`): profile and bio, highlights, the grid, the post viewer with video and carousel swiping, the content/preview toggle, Plan grid, Post, the three-dot menu and Settings (bio, profile picture and highlights). It reads the same posts as the calendar and refreshes whenever they change here; a plan-grid save or a duplicate in the widget updates this page at once. Opening a post shows it as it will look on Instagram first, sized to fit the screen and shown over the whole window so it's larger than the panel; **View content** switches to the caption, media and details. The preview shows the plan only: it isn't synced with the live Instagram page, so its grid, profile name, handle and picture come from the planner and the preview's own Settings, not from the connected account. In the post viewer, the three-dot menu has **Duplicate post** and **Open post** (opens the post editor in place). Underneath it, **Unscheduled Posts** holds posts you've decided to make that don't have a date yet (newest first, filter by pillar). Drag one onto a day to plan it (it becomes Planned), or drag a post from the calendar back down to take its date off (it becomes Unscheduled); everything else on the post is kept. It's the same record throughout: a post's place follows its date, also when the date is changed in the post editor or the full feed preview, and unscheduled posts only join the feed preview once they have a date.
- **Ideas**: a visual ideas library; "Make a post" turns an idea into an unscheduled post with everything carried across (choose its format there or later). It never schedules it by itself. Once an idea is a post it leaves the Ideas tab (the idea is kept, and the post still points to it).
- **Pillars**: a simple list of your content pillars with how much each is used (posts, planned, published, ideas, share of posts). Click a pillar to open its own page: rename it, change its colour, and write up its description, goal, guidelines, content examples, hashtags and notes, then **Save pillar**; it's all kept. The page also lists the posts and ideas that use it, each with a small square picture where it has one. **Add a pillar** starts a new one; the three-dot menu reorders or removes one. Renaming moves its posts and ideas with it. Pillars are no longer edited inside the feed preview.
- **Duplicating**: ideas, unscheduled posts and posts in the feed preview have a three-dot menu with **Duplicate**, and the post and idea editors (also opened from the calendar) have a **Duplicate** button. The copy is a separate record with its own ID, keeping the content, media, caption, pillar and other details; the original is untouched. A copied post has no date, so it waits in Unscheduled Posts.
- **Reporting**: shares, saves, comments and likes first, each with its change on the previous period (shown only when that period has as much synced history); then growth and visibility charts (followers, daily reach, views), best posts and Reels sortable by each key metric, formats and pillars compared per post, the audience, and a downloadable PDF. Missing figures read "Not available" (or "—" on a post), never 0. Marking a post Published records its publication date (editable in "Published on"). Instagram posts are matched to planner posts by the "Instagram link" on a post, or automatically when there's exactly one Instagram post that day. Drive photos and videos come through `/t`, `/v` and `/f` on the site. Shared Drive *files* work without a key; to show a Drive *folder* as carousel slides, add a Google API key with the Drive API turned on under **Settings > Integrations > Google Drive**. The full-size feed preview (`/feed/`, linked from the Calendar tab) lives in `feed/` and is built into `dist/feed/` by `npm run build`.

Use **Settings > Integrations > Test** at any time to check a connection for real.

**Campaigns.** Brand & Marketing > Campaigns lists every campaign in a table (sortable, filter by type and status) or on a board (Planning, Upcoming, Active, Completed; drag a card to change its status). Only a name is needed to start one. Each campaign opens its own workspace at `/marketing/campaigns/<id>` with three tabs:
- **Overview**: a snapshot: the description and objective, progress, budget (estimated, actual and remaining), how many activities there are with how many are completed and outstanding, what is coming up (activities and the campaign's end date) and recent activity.
- **Activity** (`/activity`; the old Touchpoints and Timeline addresses open it): everything that names the campaign, wherever it lives, in one list by date with the campaign's start, end and today marked: Content Studio posts (scheduled ones included, with their pictures), email and SMS sends, influencer and PR contacts, Planner tasks, paid advertising recorded in Finance, and manual activities. Filter by channel (Social, Email & SMS, Influencer & PR, Paid ads, Other, Tasks) and by To do or Done. Clicking an item opens its own record; nothing is copied. **Add** starts a manual activity, or a post, send, influencer contact, ad spend or task already linked to the campaign. A manual activity can still become a Planner task or a post or send (linked, and then shown as that record), be duplicated or be deleted. Every item can carry an estimated and an actual cost (**£**); the actual can be recorded in Finance as an expense, or linked to one already there. Costs are kept on a small campaign activity record that points at the post, send or contact, so the record itself is untouched.
- **Cover image**: the description box on the Overview shows the campaign's cover, or a picture from one of its linked posts when no cover is set. *Edit details* lets you upload a cover or pick one of the linked posts' pictures.
- **Results** keeps three figures apart. *Store revenue in the campaign dates*: every Shopify order in the dates, whatever brought it in (not the campaign's revenue). *Attributed revenue*: only orders whose visit came from a link tagged with the campaign's tracking tag (`utm_campaign`, set on the campaign and shown on the page; it defaults to the campaign name, e.g. `summer-glow`), with a breakdown of where all store revenue came from (email, social, paid, search, direct, not attributed). The channel cards (Meta Ads, Social, Email & SMS, Influencer & PR) sit in two rows of two. *Meta Ads*: link the campaign's ad campaigns from the card to see spend, impressions, clicks, conversions and Meta-reported revenue; Meta's revenue is Meta's own attribution and is shown beside, never added to, tracked revenue. Spend is activity costs plus Meta spend; ROAS and ROI appear only when there's attributed revenue. **Enter figures** overrides revenue or spend; entered figures are marked "Entered". No discount codes needed.

Campaign types and channels are editable lists (**Types & channels** on the Campaigns page, or **Add > Edit channels** in a campaign's Activity). Renaming one renames it everywhere; removing one leaves existing records as they are. Campaigns saved before the redesign keep all their details; "In production" reads as Upcoming and "Live" as Active.

**Influencer & PR.** A light contact list for creators and press. The table is the default (Board is one click away and remembered): contact and handle, platform, audience, engagement rate, status, outreach progress (contacted, agreed, product sent, delivered, content live), product sent, delivery date and content. There is search, status and platform filters, and every column sorts. Click a contact for the full details: contact details, dates, the products sent, what was gifted ("Product gifted"), the content link, cost, deliverables, campaign and notes.

**Brand Library.** Every brand file in one place: search, filter by category (Brand Strategy, Branding, Brand Messaging, Photography, Packaging, Creative Assets, Other) and view as a list or cards. Open a category to see its **folders** and the files at its top level; **New folder** adds one, a folder's three-dot menu renames or removes it (removing a folder never removes files: they move to the top of the category), and a file's three-dot menu has **Move to folder**. Searching, or choosing All, lists every file, with its folder shown as "Branding › Logos". Each file shows its name, type, category, when it was last updated and an optional description, with **Open** and, for uploaded files, **Download**. **Add file** takes an upload or a link (Drive, Docs, Figma, Canva or any web address); the three-dot menu edits or removes it. Files saved under the old categories are shown under the new ones: Brand Guidelines is now Branding, and files from Logos, Typography and Colour Palette are in Branding, in folders of those names (Packaging designs is Packaging). Nothing was deleted or moved in the database to do this.

**Calendar categories.** In Planner > Calendar, **Edit** beside Categories (under Show) renames and recolours categories, adds new ones, and removes one that no task or project uses. The ones the app files things under (social content, email, campaigns, launches, product, meetings, admin, reminders) can be renamed but not removed. Anyone who can edit the Planner can do this; it changes the list for everyone and is recorded in the activity log. Settings > Workspace uses the same rules.

A Google Calendar event can be filed under a category too: open it and pick one under **Category** (or choose it when adding or editing the event). The event then takes that category's colour and hides with it under Show; Meetings is the default. The choice is kept privately on your copy of the event in Google (beside your notes), so guests can file an organiser's event for themselves and nobody is notified. If a category is later removed, its events go back to Meetings.

**Commerce.** Three pages, all read straight from Shopify (nothing is copied or simulated; managing orders and products stays in Shopify, one click away):
- **Sales**: the revenue card leads the page: a compact card on a faint petal-pink wash (the only gradient on the page). Total revenue, with its change against the period before, sits on the left above net revenue, orders and average order; the revenue line is on the right, with the views and date range above it. The smooth line draws itself in, with the previous period dashed behind it. Hover any point to see that day's revenue and orders. **Daily, Weekly, Monthly and Yearly** views: picking one the current period can't show switches to a period that suits it (Yearly uses the last 3 years, counted by year; periods over about 13 months fetch totals only, so they stay quick). Periods: today, this week, this month, last month, the last 30 or 90 days, the last 12 months, the last 3 years or your own dates.
  - **Live orders** sits in a slim row under the chart, newest first. The page asks Shopify every 30 seconds while it's open (and straight away when you come back to the tab). A new order slides in at the front, the total rolls up with a small "+£" note, and the line eases up to the new figure. Orders already there when the page opens are never treated as new.
  - **Where revenue comes from** shows a donut and a table with revenue, share and orders for Organic social, Email & SMS, Paid advertising, Organic search, Direct and Other & referral, with the top sources in each (Instagram, Klaviyo, Google…). It has its own date range ("Same as above" by default). Each order is read from the customer's last visit before buying, as Shopify records it. In order, the evidence is: UTM tags; ad click IDs on the landing page (gclid, msclkid, ttclid…; fbclid alone doesn't count, because Meta adds it to ordinary links too); the marketing activity Shopify linked; Shopify's visit type; then the referring site. A visit with no referrer counts as Direct. Orders without any of this (in-person POS sales, draft orders, visits Shopify couldn't track) are shown separately as **Not attributed**, hatched grey, with the reason, never guessed into a channel. Klaviyo's own revenue attribution stays on the Email & SMS page; it isn't mixed in here, because it would double count orders. If Shopify won't share visit data, the section says so and the rest of the page carries on.
  - Below: gross to net (gross sales, discounts, refunds, net sales) and the five most recent orders with **Manage orders in Shopify**. The old Orders page is gone; its address opens Sales.
- **Product Performance**: the top three bestsellers with product pictures, revenue or units (switchable) by product, a comparison chart of up to three products over time, and every product with units, revenue, share, average price, change on the previous period and a trend line.
- **Inventory**: current stock, low-stock alerts, reorder thresholds, units sold in the last 30 days, estimated days of stock left and when it runs out, with search and a "Needs attention" filter.

Every panel has a clear empty state when there's no data or Shopify isn't connected, and all motion stops with "reduce motion" switched on.

**Products.** Three pages: Products, Costing and Manufacturers. Each product's own page holds everything about it (old Development, Compliance and Launches links open Products).
- **Products**: small picture cards with the name, category, a quiet status (Concept, Development, Sampling, Ready to launch, Live, Discontinued), retail price and manufacturer. Filter by status; a new product needs only a name. **Edit categories** renames, recolours, adds or removes categories (a rename carries to every product using it).
- **The product page** (`/products/products/:id`) has five tabs. *Overview*: description, details, pricing with the costing scenario in use, and "More details". *Development*: a five-stage tracker, formulation notes, the formulator (the page calls the manufacturer record a formulator), and the **development timeline**. It has four kinds of entry, each with its own short form: **Formulator conversation** (formulator, date, what was discussed, an optional quote or terms and link), **Sample requested** (formulator, version, what's requested, requested and expected dates), **Sample received** (arrival date, version, formulator, reference, notes, photos and files) and **Sample review** (the sample it's about, a 1–5 score and note for performance, texture, scent and appearance, a verdict and the changes requested). A new entry starts from what's already logged: the formulator from the product or the last entry, a received sample from the latest request, a review from the latest sample received. Logging a request, a received sample or an approving review moves the stage forward (never back), so there's nothing to update twice. Entries show newest first on one line (oldest first if you prefer), with their version, a link to the formulator, and the links between a request, the sample that answered it and its reviews; filter by kind or version. A sample review reads as one compact list, a row per category with its small score dots and note side by side, the version, date and verdict together in the header, and the changes requested in a softly tinted panel at the bottom. Notes everywhere on the product (description, formulation, packaging, supplier notes and every timeline entry) can be formatted: the small toolbar above each note adds **bold**, *italic*, bulleted and numbered lists (Ctrl/Cmd+B and I work too, and Enter continues a list). Entries saved before keep their text: notes read as conversations, sample requests as Sample requested and sample feedback as Sample review. *Packaging*: specification, materials, dimensions, suppliers and the Drive folder. *Documents*: no set template. Make folders as you need them (a PIF folder, testing, labels…), add documents with a Drive link or an uploaded copy, a status and a review date, move them between folders, rename or remove folders (their documents move out, never deleted) and remove documents. *Launch*: plan the launch (nine Planner tasks dated back from launch day), move its date, tick tasks off.
- **Costing**: the calculator is unchanged (inputs left, live figures right). Scenarios are grouped by product, can be updated or saved as new, compared side by side (manufacturing, packaging, landed cost, prices, margins, contribution, break-even), and "Use these prices on the product" saves the scenario and puts its retail, wholesale and landed cost on the product, marking it "in use".
- **Manufacturers**: an outlined row per supplier (manufacturers, packaging, raw material and others) with contact details, MOQ, lead time, payment terms, Drive links to quotes and documents, and notes. Each supplier's page lists the products it makes or supplies and can link more.

Older records keep what they stored and read as the simpler lists: old product statuses (e.g. "samples received" reads as Sampling), compliance statuses ("in place" reads as Complete) and supplier types ("formulator" reads as Manufacturer).

**Finance.** Two pages, kept light: it's a clear picture and a record of what Aṣani spends, not accounting software.
- **Overview** (pick a month): *Total revenue* (Shopify net sales), *Logged expenses*, *Gross profit* (revenue minus product costs, from the unit costs on your products) and *Estimated net profit* (gross profit minus logged expenses). Below: revenue vs expenses for the last six months (hover a month, or "Show as a table"), spending by category, recent expenses and product profitability.
- **Expenses**: name, amount, date, category, supplier, an optional campaign, notes and the receipt or invoice itself (PDF, JPG or PNG, stored with the expense, not just a Drive link). Click an expense to edit it, preview, download, replace or remove its file. Export CSV is unchanged. An expense linked to a campaign counts towards that campaign's budget.
- Budgets are set on campaigns only; the old Budgets page is gone (its address opens the overview, and nothing saved was deleted).

### Brand fonts and colours
**Changing the logo:** a Super Admin can upload a new logo in **Settings > Brand**, no code change or deploy needed. There are three: the main logo (sidebar and loading screen), the sign-in page logo and the **favicon** (the browser tab's icon, also shown in place of the logo when the sidebar is folded to icons; a square image works best). PNG, JPG or WebP under 2 MB; **Use original** goes back to the built-in one. Each change is in the activity log.

The built-in logo in `public/brand/` was cut from your own logo artwork (not retyped).

**The look:** clean and mostly white, with the Content Calendar as the reference: white cards with delicate borders and soft shadows, deep navy text (#23263A) with a muted grey for secondary text, and the palette kept to accents, tags, charts and small highlights rather than whole sections. Page titles sit straight on white. The sidebar carries the one gradient of note, a soft petal-pink wash after the Aṣani logo; the only other is a faint wash on Unscheduled Posts. No gold accents. Numbers count up when they load, charts draw in, and cards, buttons and tabs have small hover and press touches; all motion stops for anyone who has "reduce motion" switched on.

**Changing the colours:** a Super Admin can change the brand colours in **Settings > Brand > Colours**. Each one shows an example of where it's used, and a preview of the app updates as you pick; nothing changes for anyone else until you press **Save colours**. **Back to brand colours** restores Powder Blue #97C2CC, Baby Blue #E9F7FC, Petal Pink #F3C6D0, Blush #F9E6EA, Buttercream #FFF0C9 and Soft Sage #C9DCCB, with text and buttons in navy #23263A. Lighter and deeper shades are mixed from these automatically. The colours are saved under `theme_v4`, so colours saved before this palette don't override it. Charts use stronger accents from the same family (blue #1E8AB0, rose #C2507A, violet #7A5CC8, green #4E9A5B, in that order), checked to stay distinguishable for colour-blind readers.

Fonts come from your Adobe Fonts web kit (`nui5azi`, linked in `index.html`):
- **Montserrat** for everything: text, buttons, labels and headings
- **Rafaella** only for the biggest titles: add the class `title-xl` to a heading to use it (today that's the Home greeting)

Adobe only serves the kit to websites listed in it. In fonts.adobe.com > My Adobe Fonts > Web Projects > your project, add `asani-house.pages.dev` (and your custom domain if you add one). If the kit can't load, the app falls back to the bundled Montserrat.

---

## 3. Adding your team

Settings > People > **Invite someone**. Pick their access level and teams, then send them the invite link (valid 7 days). They join with Google using that email, or set a password.

- **Roles** decide what they can *do* in each section. Adjust the grid in Settings > Roles & permissions (Super Admin only).
- **Teams** decide which sections they can *open* (below Admin). Marketing, Product and Finance exist already; add more in Settings > Teams. Overview and Planner are always open.
- **Removing** someone cuts their access immediately. Their past work and history stay.
- **Forgotten password:** open their profile in Admin > People > make a new link.

Every add, edit, delete, invite, sign-in, failed sign-in, permission change and automation is in **Settings > Activity log**, and each record has its own History tab. The log is locked at database level: entries can be added but never edited or deleted, by anyone.

---

## 4. Looking after it

- **Backups:** D1 keeps 30 days of point-in-time history (Cloudflare dashboard > D1 > Time Travel). For a copy on your computer: `npx wrangler d1 export asani-house --remote --output backup.sql`
- **Updating:** change the code, then `npm run deploy`.
- **New database changes:** add a new numbered file in `migrations/`, then `npm run db:migrate`.
- **Adding a new database** (for example wholesale accounts): add it to `shared/collections.ts`. It gets a form, table, board, search, CSV export, links, permissions and history automatically.
- **Automations** (launch and campaign tasks that move with their dates) live in `functions/_lib/automations.ts`; the task lists are plain text there if you want to edit them. Campaign workspace, list and touchpoint/task syncing live in `functions/_lib/campaigns.ts`.
- **Cloudflare build settings** (Workers & Pages > asani-house > Settings > Build): build command `npm run build`, build output directory `dist`.
- **Automated tests:** `npm test` runs the API against a local copy of the database and file storage (a few seconds).
- **Testing on your computer:** copy `.dev.vars.example` to `.dev.vars`, run `npm run db:migrate:local`, then `npm run dev`.

## How it's built

- `functions/api/[[route]].ts`: the API (sign-in, users, teams, audit, records, files, integrations)
- `functions/_lib/`: password hashing, permissions, activity log, automations, Shopify/Klaviyo/Google clients
- `shared/collections.ts`: every database's fields, roles and default permissions, shared by the API and the screens
- `src/`: the React front end
- `migrations/`: database tables

Passwords are hashed with PBKDF2, sessions are HTTP-only cookies kept for 30 days, every change request is checked for a same-site header, and file downloads require a signed-in session.

## Where the build is against the brief

| Phase | Status |
|---|---|
| 1 Foundations: design system, navigation, database, sign-in, profiles, permissions, settings, search | Built |
| 2 Daily operating system: Overview, Planner (day/week/month/agenda), tasks, projects, Google Calendar, notifications, quick capture | Built |
| 3 Brand & Products: library, content calendar, Instagram grid, ideas, campaigns, products, manufacturers, compliance, costing, launches | Built on the same foundations |
| 4 Commerce & Finance: Shopify sales (with live orders), product performance, inventory, expenses with receipts, profitability | Built; Shopify panels need the connection to show numbers |
| 5 Klaviyo reporting | Built; needs the Klaviyo key |

**Notifications** (the bell): grouped by day (Upcoming, Today, Yesterday, then the date). Each kind has its own emoji: 💌 new email, 🙋‍♀️ assigned to you, ⏰ due today, 🚨 overdue, 📋 compliance, 📦 stock, 🔌 a sync problem. Tapping or clicking anywhere outside the bell (or any menu) closes it. Opening one marks only that one read; **Read all** marks them all read and **Clear all** empties the list for you (an alert that's been cleared comes back only if it changes, for example a task that becomes overdue). Nothing is deleted.

**Alerts while Aṣani HQ is closed** (phone or computer). A 💌 for each new email the moment it arrives, laid out like Gmail's: the sender and subject in the bold title, then the first lines of the email, and a 🙋‍♀️ when someone assigns you something. Turn them on per device in **Settings › Profile › Alerts on this device** (or from the bell); **Send a test alert** checks it. On iPhone or iPad (iOS 16.4+) they only work in the Home Screen app: in Safari tap Share › **Add to Home Screen**, open Aṣani HQ from that icon, then turn alerts on. They respect “New email arrives” in your notification choices.
How it works: Gmail tells a Google Cloud Pub/Sub topic when mail arrives; Pub/Sub posts to `/api/gmail/push?token=…` (a random token only this app knows); the app looks up what's new and sends each signed-up device an alert by Web Push, encrypted for that device alone and signed with a key the app makes once and keeps encrypted. Each email alerts once, however often Gmail reports it. Gmail's watch lasts a week and renews itself whenever alerts arrive or anyone opens the Inbox.
One-time setup (a Super Admin, about 5 minutes), in the same Google Cloud project as the sign-in: turn on the **Cloud Pub/Sub API**; create a topic (e.g. `gmail-asani`); on the topic's Permissions add `gmail-api-push@system.gserviceaccount.com` as **Pub/Sub Publisher**; create a **Push** subscription on it whose endpoint is the **Gmail alerts address** shown in Settings › Integrations › Google Calendar › Edit keys (keep it private); paste the topic's full name (`projects/…/topics/gmail-asani`) in **Gmail alerts topic** there and save. Settings › Profile then shows “Gmail is sending new mail instantly”, or Google's reason if not.
