# Changelog

## 1.3.1

- Recover a poll created before the add-on migration by finding it in the tournament group history when its local registry record is missing.
- Log poll request errors in the add-on log and status page.

## 1.3.0

- Send signed PNG images with an optional caption to the configured WhatsApp groups.
- Validate image payloads and avoid storing image data in the sent-message registry.

## 1.2.0

- Read voters who selected the first poll option for a previously sent native poll.
- Publish the voter list to Home Assistant as `sensor.panzathinaikos_poll_votes` through the Supervisor Core API proxy.
- Exclude the configured account owner from the published voter list.

## 1.1.0

- Add optional Panza News and Panza Quote WhatsApp group destinations.
- Send signed text messages to the news and quotes groups while keeping native polls for Terni League and Copa Facil.

## 1.0.3

- Survive transient WhatsApp Web load errors (`Network.getResponseBody`) instead of crashing.
- Retry WhatsApp initialization automatically with backoff after network errors or disconnects, so no manual add-on restart is needed.

## 1.0.2

- Support signed match-day reminder text messages in addition to native polls.

## 1.0.1

- Publish the add-on through the GitHub repository and GitHub Container Registry.
- Enable Home Assistant update detection and automatic updates.

## 1.0.0

- Initial local add-on.
