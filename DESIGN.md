---
name: Underlying Lab
description: Swiss timetable clarity for structured product research.
colors:
  navy-deep: "#0c2239"
  railway-navy: "#102c4a"
  navy-raised: "#183c5b"
  navy-muted: "#285573"
  supporting-blue: "#256b96"
  pale-blue-gray: "#e7f0f4"
  pale-blue-wash: "#f2f7f9"
  ink: "#1c2d3d"
  ink-soft: "#526575"
  muted: "#788a98"
  divider: "#dce5e9"
  divider-strong: "#cad7dd"
  white: "#ffffff"
  work-surface: "#f3f6f7"
  state-green: "#16866c"
  green-wash: "#e6f4ef"
  state-red: "#bf463b"
  red-wash: "#faecea"
  state-amber: "#a46b1f"
  amber-wash: "#fbf3e7"
typography:
  workhorse:
    fontFamily: 'ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
    fontSize: "11px"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "0em"
    fontFeature: "tabular-nums lining-nums"
  headline:
    fontFamily: 'ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
    fontSize: "clamp(24px, 2.2vw, 31px)"
    fontWeight: 620
    lineHeight: 1.15
    letterSpacing: "-0.045em"
  label:
    fontFamily: 'ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
    fontSize: "12px"
    fontWeight: 720
    lineHeight: 1.4
    letterSpacing: "0.12em"
rounded:
  tight: "3px"
  control: "4px"
  button: "5px"
  navigation: "6px"
  panel: "7px"
  dialog: "8px"
spacing:
  control: "8px"
  compact: "12px"
  panel: "17px"
  page: "34px"
components:
  button-primary:
    backgroundColor: "{colors.navy-raised}"
    textColor: "{colors.white}"
    typography: "{typography.workhorse}"
    rounded: "{rounded.button}"
    padding: "0 12px"
    height: "34px"
  button-secondary:
    backgroundColor: "{colors.white}"
    textColor: "{colors.ink-soft}"
    typography: "{typography.workhorse}"
    rounded: "{rounded.button}"
    padding: "0 12px"
    height: "34px"
  input:
    backgroundColor: "{colors.white}"
    textColor: "{colors.ink}"
    typography: "{typography.workhorse}"
    rounded: "{rounded.control}"
    padding: "0 9px"
    height: "32px"
  navigation-active:
    backgroundColor: "{colors.navy-raised}"
    textColor: "{colors.white}"
    typography: "{typography.workhorse}"
    rounded: "{rounded.navigation}"
    padding: "0 10px"
    height: "39px"
  candidate-row:
    backgroundColor: "{colors.white}"
    textColor: "{colors.ink}"
    typography: "{typography.workhorse}"
    padding: "0 6px"
    height: "45px"
---

# Design System: Underlying Lab

## Overview

**Creative North Star: "The Swiss Timetable"**

Underlying Lab is a calm structuring desk under ordinary office light: the deep railway-navy navigation shell frames a pale blue-gray work surface, while white table rows make candidate economics easy to scan. The interface borrows the Swiss timetable's precision and legibility, not its ornament. It should feel like a practical finance tool with an explicit route through product observations.

Compact tabular numerals, crisp separators, aligned labels, and restrained color keep dense terms and estimates readable. Familiar web navigation, filters, controls, sorting, and tables retain familiar platform behavior. A connected observation-date route shows every scheduled marker, yearly labels, and maturity, then carries that sequence into candidate comparisons. Synthetic demo status stays visible in the banner, terms and filter labels, and result data status.

**Key Characteristics:**
- Railway-navy navigation against a light blue-gray work surface
- Compact, aligned finance tables with readable labels and tabular figures
- A connected observation route linking terms to candidate payoff comparisons
- Clear synthetic-data status and green or red outcome states

## Colors

The palette pairs a deep railway shell with quiet blue-gray surfaces; status colors appear only when a value has a state meaning.

### Primary
- **Railway Navy** (#102c4a): Main navigation shell and identifying frame.
- **Deep Railway Navy** (#0c2239): Deep shell details and high-contrast interaction states.
- **Raised Navy** (#183c5b): Primary action surfaces and emphasized navigation.
- **Supporting Blue** (#256b96): Secondary emphasis, active controls, and route details.

### Neutral
- **Work Surface** (#f3f6f7): Main page background.
- **Pale Blue Gray** (#e7f0f4) and **Pale Blue Wash** (#f2f7f9): Quiet contrast panels and low-emphasis highlights.
- **White** (#ffffff): Table rows and control faces.
- **Ink** (#1c2d3d), **Soft Ink** (#526575), and **Muted** (#788a98): Reading, labels, and tertiary information.
- **Divider** (#dce5e9) and **Strong Divider** (#cad7dd): Hairline separators and control outlines.

### Secondary
- **State Green** (#16866c) and pale green wash (#e6f4ef): Favorable or confirmed outcomes.
- **State Red** (#bf463b) and pale red wash (#faecea): Adverse outcomes.
- **State Amber** (#a46b1f) and pale amber wash (#fbf3e7): Cautionary states.

### Named Rules
**The Timetable State Rule.** Green, red, and amber encode outcome state only. Use navy and blue for interaction and structure.

## Typography

**Display / Body / Label Fonts:** The system UI stack (`ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`) keeps the interface native and crisp. Tabular and lining numerals align coupon, probability, and barrier values. Functional labels use an 11px floor; explanatory copy and section labels use 12px for reliable reading.

### Hierarchy
- **Headline** (620, `clamp(24px, 2.2vw, 31px)`, 1.15 line-height, −0.045em tracking): Page title.
- **Title** (650–660, 12–15px): Panel and results headings.
- **Body** (400, 12px, 1.5 line-height): Explanatory and standard control content.
- **Label** (720, 12px, 1.4 line-height, 0.12em tracking): Overlines and section labels; field and table labels use at least 11px with less tracking.
- **Numeric data** (tabular and lining numerals): Align figures across inputs, table columns, and comparison routes.

## Layout

At desktop width, a 226px full-height navy sidebar surface anchors the two-column workbench; its inner navigation rail stays sticky in the viewport. The workbench has a 274px product and universe setup panel beside the flexible candidate results area. The page content is centered up to 1640px, with 34px standard horizontal inset and a dense 8–17px component rhythm. At 1500px the setup column grows to 292px; at 1180px the shell and setup column tighten. At 920px the full-height sidebar narrows to a 64px icon rail while its inner rail remains sticky, and results controls wrap. At 700px navigation becomes a sticky 55px top rail, panels stack, and the 880px minimum-width candidate table scrolls horizontally with an explicit swipe cue. The observation route renders each date marker plus maturity; annual markers carry year labels.

## Elevation & Depth

The interface is mostly flat: white and pale blue-gray surfaces, borders, and tonal shifts define structure. Small shadows mark the primary action, workbench edge, toast, and modal. There is no sticky shortlist bar.

**Shadow Vocabulary:** `0 1px 2px rgba(12,34,57,.15)` on the primary action; `0 1px 3px rgba(21,48,66,.035)` on the workbench; `0 8px 24px rgba(0,0,0,.12)` on transient toast feedback; `0 16px 38px rgba(0,0,0,.18)` on the modal.

## Shapes

Use practical corners: controls are 4px, buttons 5px, navigation items 6px, panels 7px, and dialogs 8px. Small status dots and route stops are circular. Thin blue-gray borders do most of the separation work; count badges may be pill shaped.

## Components

- **Navigation:** A full-height navy outer surface carries the desktop sidebar, with a viewport-sticky inner rail. It uses muted text, line icons, and a distinct active surface. The active state has a fine blue border and raised navy fill, without a side stripe. On mobile, the 55px rail is sticky at the top and presents icon controls with accessible labels.
- **Buttons:** Compact controls are 34px high with 12px horizontal padding and 5px corners. Primary actions use raised navy; secondary actions use white and a strong divider. Hover deepens the surface or divider, pressed buttons move down 1px, and keyboard focus uses a visible 3px blue outline with 2px offset.
- **Inputs and selects:** White faces, 31–34px height, 4px corners, and clear blue-gray borders. Numeric fields use tabular figures. Focus strengthens the border while preserving native input and select behavior.
- **Chips and status labels:** Lightly filled tags distinguish demo terms, counts, and data quality. The banner, demo terms and filter labels, and result data status identify synthetic values; state colors remain tied to meaning.
- **Candidate table:** The main working surface has aligned columns, crisp separators, 11px sortable headings and values, and white rows. Mobile keeps the table wide and provides an explicit horizontal-scroll cue.
- **Signature component — Observation route:** A thin connected line carries every observation marker and the maturity endpoint; yearly labels orient the schedule. The same schedule appears in comparison profiles.
- **Comparison cards:** Compact white-to-pale surfaces use a thin border and small connected date track, with candidate names and key estimates above it.

## Do's and Don'ts

### Do:
- **Do** keep figures tabular and align estimates by column.
- **Do** render the full observation schedule, yearly labels, and maturity endpoint.
- **Do** preserve the navy shell, pale blue-gray work surface, white rows, and crisp dividers.
- **Do** identify synthetic demo inputs and estimates across the banner, configuration labels, and results.
- **Do** keep narrow-screen navigation accessible and the wide candidate table horizontally scrollable with a cue.

### Don't:
- **Don't** use green, red, or amber as decoration; reserve them for favorable, adverse, and cautionary states.
- **Don't** turn the dense finance workspace into oversized cards or spacious editorial layouts.
- **Don't** add ornamental imagery or decoration that obscures the observation route or table comparisons.
- **Don't** present synthetic demo data or estimates as live market inputs or executable pricing.
