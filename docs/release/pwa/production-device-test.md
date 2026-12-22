# Production device test runbook

Device testing runs on production, `https://app.threadflo.in`, inside a dedicated test business marked as demo. Founder decision, 21 December 2026: production is the origin merchants will install, and there is no staging deployment yet. The full checklist is [device-checklist.md](device-checklist.md); this page is the order to work through it on production. Record each result in the platform matrix in [acceptance.md](acceptance.md).

## Safety rules

- **Use only the test business.** Never open a real merchant's business on a test device.
- **The test business is marked demo.** `business_groups.is_demo = true` blocks all accounting sync (Tally and Zoho) for it and shows a test banner.
- **Connect nothing to it.** No Tally, Zoho, Shopify, Razorpay or Meta, and no Bridge printer except a test printer.
- **Use synthetic data.** Made-up items, suppliers and customers. Do not upload real merchant invoices.
- **Skip the "Release switch" section** of the checklist on production. It needs builds swapped mid-test; the automated browser suite covers it.

## Step 1: Create the test business (founder, about 10 minutes)

1. On a computer, open `https://app.threadflo.in/signup`.
2. Create an organisation named **threadflo device test**, with an email address you control that is not a merchant's.
3. Confirm the email if asked, then sign in once and leave everything empty.
4. Tell Claude the business name. Claude marks it as demo in production (`is_demo = true`) and checks that the test banner shows. Nothing else in production changes.

## Step 2: Add test data (founder, about 15 minutes)

In the test business, through the normal screens:

1. Two suppliers and two customers with made-up names.
2. Five items, with codes and prices, including one with sizes or colours.
3. One purchase receiving stock for those items, so there is stock to sell.

## Step 3: Install on each device

Do this on one Android phone with Chrome and one iPhone with Safari. Add an iPad and desktop Chrome or Edge if available. Follow [Install](README.md#install). For each, record the device, OS version and browser version, and the build: open `https://app.threadflo.in/pwa/release` in the browser and copy the `releaseId`.

## Step 4: Run the checklist on each device

Work through [device-checklist.md](device-checklist.md) sections **Install and sign-in** and **Operations**, in the installed app and once in the browser. Mark each row PASS, FAIL or NOT_RUN, with a screenshot for any FAIL.

## Step 5: Offline guardrails (each device, about 10 minutes)

1. Signed in, put the phone in aeroplane mode on the Sales screen. Expect **Network unavailable**, and that nothing posts.
2. Tap **More**. Either the More screen opens with **Offline notes** in the banner (tap it), or the offline page opens straight away because the screen could not load. On the offline page, save one sale note, then close the app completely.
3. Still offline, open the app from the home screen. Expect the offline page, with the saved note listed.
4. Turn the network back on and tap **Try again**. Expect **1 offline note to enter**.
5. Tap **Review**, open Sales, record the sale properly, return and tap **Mark as entered**. Expect the note to disappear and the sale to appear exactly once.
6. Sign in on the same device as a second test user in a different test business, if one exists. The first business's notes must not appear.

## Step 6: Report

Send Claude the results: device, mode, PASS/FAIL per row, screenshots of failures. Claude updates the matrix in [acceptance.md](acceptance.md) and opens fixes for anything that failed.
