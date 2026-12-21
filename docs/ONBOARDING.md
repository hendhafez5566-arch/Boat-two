# First workspace onboarding

Use a dedicated test workspace for rehearsal. Record links to internal audit entries and masked identifiers in the handover. Keep provider tokens and invitation URLs out of the evidence.

1. **Customer owner** opens `/register` and creates the workspace. **Platform operator** confirms the email out of band, checks `/dashboard` for the assigned plan and trial end, and records the workspace, confirmation date and plan.
2. **Platform operator** configures the Meta app secret and verification token in the API environment. **Customer owner** adds the phone number ID, access token and WABA ID in `/dashboard/channels`. The API stores credentials encrypted and the UI does not return the token. Record the channel name and masked phone number ID.
3. **Platform operator** configures the Meta callback at `<PUBLIC_API_URL>/webhooks/whatsapp` and subscribes to `messages` and `message_template_status_update`. **Customer owner** sends one inbound message from the test phone. Record the inbox conversation and the provider callback timestamp.
4. **Customer owner** submits a template in `/dashboard/templates`. Record the template ID, Graph status and the interval between submission and approval. For a rejection, record the reason, revise the draft and submit it again.
5. **Customer owner** creates and publishes a keyword flow in `/dashboard/flows`. Trigger it from the test phone and record the published version, keyword, inbound message and reply.
6. **Customer owner** creates a web channel in `/dashboard/channels` and sets `allowedOrigins` to the exact HTTPS site origin via `PATCH /channels/:id`. Embed the snippet, open the live page and send a message. Record the allowed origin and inbox message.
7. **Customer owner** copies an invitation link from `/dashboard/team` and gives it directly to the test agent. Confirm the agent signs in, can handle an assigned conversation, and receives 403 for owner-only operations. Record the invitation and membership audit entries.
8. **Platform operator** confirms the Stripe customer, plan and webhook that applied it, or records the approved manual assignment and reason. Use Stripe test mode for the rehearsal.
9. **Platform operator** records the latest complete backup, the restore rehearsal date and the result of a test alert sent to the on-call recipient.
10. **Platform operator** gives the owner the support contact and explains the WhatsApp 24-hour free-text window, template approval delays, copied invitation links and the current operator-assisted account recovery process. Record the owner's acknowledgement.
