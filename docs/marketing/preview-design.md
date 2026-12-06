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
