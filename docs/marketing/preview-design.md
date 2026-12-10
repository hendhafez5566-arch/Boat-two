# Bot Two marketing design reference

The baseline is Railway Preview at `9c0a40ad` on `qa/commercial-launch` (PR #48). The web and API deployment records point to the same commit. The authenticated Arabic workspace dashboard and Social Publishing were reviewed in the cloud browser. The social publishing screen reports that this environment has external delivery disabled.

| Area              | Reference for marketing                                                                                                                                                                                                    |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Navigation        | Keep the dark workspace sidebar, the existing mobile drawer, line icons from `NavIcon`, and the existing selected-link treatment.                                                                                          |
| Colour            | Use the workspace's inherited `--primary`. The observed tenant uses purple accents. Use `--canvas`, `--surface`, `--line` and semantic status colours for the remaining layers. Reserve channel colours for small accents. |
| Typography        | Inherit the workspace font and direction from the document. Use the existing `.page-heading` and shared text-size tokens.                                                                                                  |
| Controls          | Use the workspace buttons, select styling, focus styles and shared `Dialog` and `statusLabel` behaviours. Keep one set of filters per view.                                                                                |
| Layout            | Use modestly padded white cards, slim borders, `--radius-md`, and `--shadow-xs`. Match the compact sections and inline actions on the dashboard.                                                                           |
| Responsive        | Let toolbars wrap and use logical CSS properties. For narrow calendars, present the selected period as an agenda so entries remain usable.                                                                                 |
| Existing features | Keep `/dashboard/campaigns` and `/dashboard/social/*` valid. Use the current campaign controller, social service, delivery worker and effect ledger.                                                                       |

## Official Meta references

- [Instagram API changelog and Instagram Login scopes](https://developers.facebook.com/docs/instagram/platform/instagram-api/changelog/)
- [Meta Webhooks and permissions](https://developers.facebook.com/docs/graph-api/webhooks/)
- [Meta Marketing API](https://developers.facebook.com/documentation/ads-commerce/marketing-api)

App configuration and approved scopes for each account must be verified before live comment automation or paid advertising can be accepted.

## Implementation and verification

- Posts use existing channel records, social publishing worker, attachment storage and AI budget ledger. A multi-account save creates one editable draft per account in one transaction. A schedule may be edited while it remains in the future and has no external effects.
- The Meta webhook queue records Facebook feed comment additions and Instagram comment events. Public reply rules match whole phrases, support exclusions, prefer post-specific rules, and limit each author to one automatic attempt per channel per 24 hours. The effect ledger prevents an uncertain provider reply from being automatically replayed. The execution log indicates when a reply needs review.
- Public replies require an active matching account, external delivery enabled, and a verified app token with `pages_manage_engagement` (Facebook) or `instagram_manage_comments` (Instagram with Facebook Login). Receiving live events also requires the relevant Meta App Review/Advanced Access and subscriptions to Facebook `feed` and Instagram `comments`. Existing messaging OAuth scopes remain in place pending confirmation of approved marketing scopes.
- The report exports daily UTC activity from stored posts and comments. Reach, ad spend, attributed conversions, and campaign revenue are unavailable here. The paid ads page stores editable Click-to-WhatsApp drafts and budget proposals in the workspace. Draft saving never calls Marketing API.
- Plan controls currently cover social accounts, new posts per month, scheduled posts, comment rules, automatic reply attempts per month, reporting access and ad drafting access. Automatic attempts count toward the cap even when the result is uncertain so retries cannot exceed the plan's allowance.

Pending acceptance includes private replies and contact/Flow/Inbox handoff, Meta advertising account OAuth and ad lifecycle, external analytics and attribution, provider post deletion, and live Preview testing with signed-in test workspaces and approved Meta assets.
