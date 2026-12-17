# Changelog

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
