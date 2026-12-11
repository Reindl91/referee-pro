# Native beta invitation mail (isolated feature)
This branch is not a deployment. Existing pilot invitations and production remain unchanged.
Before merging:
- Set a new sending-only Resend API key scoped to the verified sender domain as the server-only Worker secret RESEND_INVITE_API_KEY on refpro-api-test. Do not copy it into source, Pages variables or chat.
- Set RESEND_INVITE_FROM as a server-only Worker secret containing the verified sender email address, without display name.
- Confirm tracking opt-out on the verified domain. No remote images or tracking code in this template.
- Review privacy text for transactional invitation email processing. Configure no new paid service.
- Deploy only during an agreed beta maintenance period, with registration closed for the existing live-storage fixture gate; never overwrite actual invitations or accounts. Perform live sending first to the operator's own designated test address after confirming capacity.
The existing admin-only invitation RPC enforces legal readiness, pilot capacity, recipient binding and expiry. The Worker reserves at most 10 mail attempts per UTC day. The result distinguishes provider acceptance from unconfirmed sending and leaves the manual link available. No persisted delivery-event status or webhook is implemented yet; for a lost link, revoke the outstanding invitation and create a new one. Do not auto-retry a new invitation on uncertain network outcomes. The endpoint is restricted to the isolated project and fixed beta origin.
