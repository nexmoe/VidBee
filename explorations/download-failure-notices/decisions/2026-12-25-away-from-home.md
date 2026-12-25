---
type: Decision
title: Home gets a red dot and a pause sends one desktop notification
date: 2026-12-25
state: answered
chose: benjamin
asked: dialog
options:
  - "Dot, and one alert on pause"
  - "Red dot only"
  - "Nothing"
recommended: "Dot, and one alert on pause"
answer: "Dot, and one alert on pause"
---

## Question

How should Benjamin learn of failed downloads on another VidBeep page or in another app?

## Answer

Benjamin chose the recommended option in the [dialog](../CAPTURE.md). Home shows a red dot in the sidebar while a notice is open. A desktop notification appears only when a group pauses, and follows the existing “Download notifications” setting.

## Rationale

A paused group waits for him, so it is worth one notification. Single failures are not. A dot alone would leave a paused group waiting unseen while he works in another app. The sidebar already supports the dot.

## Reverse

Remove the notification, the dot or both. The notice on Home does not depend on them.
