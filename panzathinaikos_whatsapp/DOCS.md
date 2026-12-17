# Panzathinaikos WhatsApp

Creates native WhatsApp polls in the configured Terni League and Copa Facil groups and sends signed text messages to the optional Panza News and Panza Quote groups.

Configure the phone number in international format without symbols, the group invite codes and the API secret. Start the add-on, open its web interface and pair WhatsApp with the displayed code.

Requests must be signed with HMAC-SHA256. Do not expose port 3217 on the router.

This add-on uses the unofficial `whatsapp-web.js` library. WhatsApp may restrict or block accounts that use unofficial clients.
