# Panzathinaikos WhatsApp Add-on

Home Assistant add-on that creates native WhatsApp polls in the Panzathinaikos Terni League and Copa Facil groups, sends signed text messages and PNG images to the optional Panza News and Panza Quote groups, and reads poll voters back into Home Assistant as `sensor.panzathinaikos_poll_votes`.

The WhatsApp session stays on the Home Assistant host. Poll requests are accepted only when signed with HMAC-SHA256 and carry a fresh timestamp and an idempotency key.

## Install

Add this repository to the Home Assistant add-on store:

`https://github.com/fest7/panzathinaikos-whatsapp-addon`

Then install **Panzathinaikos WhatsApp**, configure the phone number, the WhatsApp group invite codes and the API secret, start the add-on and pair WhatsApp from its web interface.

Do not expose port 3217 on the router. Route signed requests through a Home Assistant webhook and automation to `http://127.0.0.1:3217/poll`.

## Warning

This add-on uses the unofficial `whatsapp-web.js` library. WhatsApp may restrict or block accounts that use unofficial clients.
