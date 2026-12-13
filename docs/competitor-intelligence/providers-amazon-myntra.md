# Amazon and Myntra data: permitted options (research only)

Researched 12 December 2026 for External Intelligence V3. Paid data acquisition is not authorised, so nothing here was signed up for, trialled or bought. Prices are as published by each vendor on the research date and are in US dollars unless stated. They are a guide, not a quote.

## Summary

| Option | Coverage | Permitted for Threadflo today? | What it costs | Main limitation |
|---|---|---|---|---|
| Amazon Creators API (successor to Product Advertising API 5.0) | Amazon catalogue: search, items, variations, browse nodes | **No.** Needs an Amazon Associates account for the marketplace with 10 qualifying sales in the last 30 days | Free once eligible | Built for affiliates; eligibility is lost when sales stop. PA-API 5 calls now return 403 |
| Amazon Selling Partner API (Product Pricing `getCompetitiveSummary`, Catalog Items) | Featured offer, lowest offers, reference prices and active promotions per ASIN | **Only for a merchant who sells on Amazon India** and authorises Threadflo as a developer | Free API; requires a registered seller account and developer registration | Pricing and offer data only; no review text. Authorisation is per merchant |
| Myntra seller (partner) portal | The merchant's own catalogue, orders and returns | **Only for a merchant who sells on Myntra**, using their own access | No public API pricing; access through Myntra's seller onboarding | No public competitor or catalogue API. Nothing about other sellers |
| Bright Data Myntra scraper | Myntra product, price, rating, rating count, discount | Not authorised (paid, and it scrapes) | $1.50 per 1,000 records pay-as-you-go; free tier of 5,000 records a month | Collects through proxies; Myntra's terms restrict automated collection; legal review needed |
| ScrapingBee Myntra scraper | Price, MRP, sizes, colours, rating, review count, stock, images | Not authorised (paid, and it scrapes) | From $19 a month (75,000 credits); JavaScript rendering and premium proxies cost 5–25 credits a request | Same terms question as above |
| Apify Myntra actors (several third-party authors) | Varies by actor: products, prices, sizes, ratings | Not authorised (paid, and it scrapes) | Usage-based Apify credits | Quality and maintenance vary by actor author |
| Keepa API | Amazon price history (Keepa lists amazon.in among its locales) | Not authorised (paid) | Published third-party guides put it from about €19–49 a month in tokens | Price and rank history only |
| Rainforest API and similar | Amazon product, offers, reviews | Not authorised (paid, and it scrapes) | Pay per request | Same terms question as above |

## What the pipeline does without them

The V3 pipeline reads only what Shopify storefronts publish to every visitor (`/products.json`, `/products/<handle>.js`, `/meta.json` and the product page). That covers Indian direct-to-consumer brands, which is where Threadflo's merchants and their closest competitors sell. Amazon and Myntra listings stay **manual analyst checks**, as in V2:

- In the test browser, Amazon.in was blocked and Myntra navigation was refused, so marketplace pages could not be read even by hand from this environment.
- Earlier V2 studies used a Myntra listing an analyst opened in a browser; that remains the method when a marketplace competitor matters.

## Decisions for the founder (not taken here)

1. **Whether any merchant will authorise Threadflo on their Amazon or Myntra seller account.** That is the only $0, terms-compliant route to marketplace data, and it covers only that merchant's own listings plus Amazon's offer summary per ASIN.
2. **Whether to fund a paid marketplace source**, and which, after a terms and legal review. The cheapest published option for Myntra product data is Bright Data at $1.50 per 1,000 records (a free tier of 5,000 records a month exists, but even a free trial is an account and was not created).
3. **Whether to apply to Amazon Associates** to reach the Creators API. It needs 10 qualifying sales in 30 days and is meant for affiliate publishers, so it is a poor fit for a merchant tool.

## V4 update (13 December 2026): more marketplaces and cost per merchant

Still research only. Nothing was signed up for, trialled or bought.

| Option | Coverage | Permitted today? | Published price | Note |
|---|---|---|---|---|
| Flipkart Affiliate API | Product search, product by ID in "actively marketed categories", offers, deals of the day | Only for a registered Flipkart affiliate | No price published on the overview page | Built for affiliates, like Amazon's Creators API; the overview does not say whether price and stock are included |
| Flipkart Marketplace Seller API | The merchant's own Flipkart listings and orders | Only for a merchant selling on Flipkart, with their authorisation | Free API | Own listings only |
| Keepa API | Amazon price and rank history, amazon.in included (domain 10) | Not authorised (paid) | From €49 a month for 20 tokens a minute | Flat fee shared across merchants |
| DataForSEO Merchant (Amazon) API | Amazon product (ASIN) and listing pages | Not authorised (paid, collected by scraping) | $0.0015 per ASIN in the standard queue | The pricing page does not say whether amazon.in is covered |
| Bright Data Myntra scraper | Myntra price, MRP, discount, rating | Not authorised (paid, collected by scraping) | $1.50 per 1,000 records; 5,000 a month free; $499 a month for 384,000 records | Myntra's terms restrict automated collection |
| Apify Myntra actors | Myntra listings, prices, sizes | Not authorised (paid, collected by scraping) | From about $0.90 per 1,000 results for the cheapest community actor | Quality depends on the actor's author |

### Estimated recurring cost per merchant

Assumptions: 10 competitor stores, about 40 tracked listings, one snapshot a day.

- **Shopify direct-to-consumer stores (what V4 runs on):** ₹0 for data. A daily snapshot of 10 stores is about 10 × (4 catalogue pages + 2 policy pages) plus 40 product pages, so about 100 requests. That fits in a scheduled job on existing infrastructure. Compute cost is negligible but has not been measured on a hosted scheduler.
- **Adding 40 marketplace listings a day (1,200 a month):**
  - Bright Data: about $1.80 a month at $1.50 per 1,000. This is within its free tier, if a paid account were authorised.
  - DataForSEO: about $1.80 a month at $0.0015 per ASIN.
  - Keepa: €49 a month flat, shared across merchants.
- **Human review:** the bigger cost (see [v4-evaluation.md](v4-evaluation.md)).

These are vendor list prices and an assumed workload, not a quote.

Sources:
- [Bright Data Myntra pricing](https://brightdata.com/products/web-scraper/myntra/price)
- [Keepa API guide](https://revenuegeeks.com/software/keepa/api)
- [Flipkart Affiliate API overview](https://affiliate.flipkart.com/api-docs/af_overview.html)
- [Flipkart Marketplace Seller APIs](https://seller.flipkart.com/api-docs/FMSAPI.html)
- [DataForSEO Amazon API pricing](https://dataforseo.com/pricing/merchant/amazon-api)
- [Apify Myntra scraper](https://apify.com/123webdata/myntra-scraper)

## Sources

- [Amazon Creators API introduction](https://affiliate-program.amazon.com/creatorsapi/docs/en-us/introduction) (eligibility: Associates account, 10 qualifying sales in the past 30 days)
- [PA-API 5 deprecation notice](https://affiliate-program.amazon.com/creatorsapi/docs/en-us/paapiv5-deprecation) (PA-API 5 calls return 403; migrate to Creators API)
- [SP-API getCompetitiveSummary reference](https://developer-docs.amazon.com/sp-api/reference/getcompetitivesummary) and [Product Pricing FAQ](https://developer-docs.amazon.com/sp-api/docs/pricing-faq)
- [Bright Data Myntra price scraper](https://brightdata.com/products/web-scraper/myntra/price)
- [ScrapingBee Myntra API](https://www.scrapingbee.com/scrapers/myntra-api/)
- [Apify Myntra actors](https://apify.com/parseforge/myntra-india-scraper)
- [Keepa API overview (third-party guide)](https://revenuegeeks.com/software/keepa/api)
