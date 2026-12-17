# Panzathinaikos WhatsApp

Creates native WhatsApp polls in the configured Terni League and Copa Facil groups, sends signed text messages and PNG images to the optional Panza News and Panza Quote groups, and reads voters for previously sent polls.

A signed request whose question is `__POLL_VOTES__:<poll-idempotency-key>` reads voters who selected the first configured poll option, excludes the configured account owner, and publishes the result to Home Assistant as `sensor.panzathinaikos_poll_votes`.

A signed request whose question starts with `__IMAGE_PNG_BASE64__:` sends the decoded PNG image to the selected group. Append `\n__CAPTION__:<caption>` to include an optional WhatsApp caption.

Configure the phone number in international format without symbols, the group invite codes and the API secret. Start the add-on, open its web interface and pair WhatsApp with the displayed code.

Requests must be signed with HMAC-SHA256. Do not expose port 3217 on the router.

This add-on uses the unofficial `whatsapp-web.js` library. WhatsApp may restrict or block accounts that use unofficial clients.
