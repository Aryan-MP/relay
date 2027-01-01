# What a long session costs

Measured on 1 January 2027 with `npm run bench -- --v0 <checkout of v0.1.0>`. Ten scripted sessions, a simulated prompt cache, one token = four characters, a cached token counted as a tenth of a new one. Read the numbers as a comparison, not as a bill.

### v0.1.0, its default (800)

| Session | Requests | Summaries | Tokens sent | From the cache | Cost in new tokens | Largest request |
|---|---|---|---|---|---|---|
| one small fix | 8 | 3 | 10,354 | 20% | 8,511 | 2,551 |
| a question | 4 | 1 | 7,952 | 0% | 7,952 | 5,552 |
| read 30 files | 60 | 29 | 368,613 | 8% | 342,808 | 8,288 |
| fix and test, 20 rounds | 80 | 39 | 96,622 | 40% | 61,601 | 1,680 |
| a long chat | 98 | 48 | 123,308 | 39% | 79,993 | 1,779 |
| noisy tests | 30 | 14 | 410,332 | 3% | 398,351 | 18,636 |
| one huge log | 8 | 3 | 2,220,592 | 0% | 2,218,749 | 758,268 |
| many searches | 80 | 39 | 144,797 | 27% | 109,776 | 2,912 |
| a day of work | 118 | 58 | 272,191 | 21% | 219,660 | 5,597 |
| 120 steps in one go | 240 | 119 | 362,641 | 33% | 253,892 | 2,284 |
| **All** | 726 | 353 | 4,017,402 | 9% | **3,701,293** | 758,268 |

Without the huge log: 1,482,544

### v0.1.0, same budget (32000)

| Session | Requests | Summaries | Tokens sent | From the cache | Cost in new tokens | Largest request |
|---|---|---|---|---|---|---|
| one small fix | 5 | 0 | 9,252 | 65% | 3,838 | 2,384 |
| a question | 3 | 0 | 7,558 | 20% | 6,176 | 5,225 |
| read 30 files | 34 | 3 | 679,707 | 67% | 266,830 | 33,608 |
| fix and test, 20 rounds | 41 | 0 | 283,502 | 94% | 44,347 | 13,339 |
| a long chat | 50 | 0 | 488,577 | 95% | 69,940 | 18,830 |
| noisy tests | 20 | 4 | 509,391 | 42% | 316,661 | 36,224 |
| one huge log | 7 | 2 | 2,220,181 | 0% | 2,217,762 | 758,268 |
| many searches | 41 | 0 | 694,464 | 95% | 100,262 | 29,419 |
| a day of work | 61 | 1 | 1,081,311 | 90% | 203,833 | 35,281 |
| 120 steps in one go | 122 | 1 | 2,031,941 | 95% | 302,789 | 35,204 |
| **All** | 384 | 11 | 8,005,884 | 62% | **3,532,438** | 758,268 |

Without the huge log: 1,314,676

### 1.0, budget 32000

| Session | Requests | Summaries | Tokens sent | From the cache | Cost in new tokens | Largest request |
|---|---|---|---|---|---|---|
| one small fix | 5 | 0 | 10,019 | 64% | 4,259 | 2,547 |
| a question | 3 | 0 | 8,004 | 21% | 6,506 | 5,383 |
| read 30 files | 31 | 0 | 339,760 | 66% | 138,390 | 18,965 |
| fix and test, 20 rounds | 41 | 0 | 291,039 | 94% | 45,663 | 13,572 |
| a long chat | 50 | 0 | 497,259 | 95% | 71,365 | 19,040 |
| noisy tests | 16 | 0 | 190,689 | 28% | 141,844 | 19,034 |
| one huge log | 5 | 0 | 37,356 | 72% | 13,279 | 9,519 |
| many searches | 41 | 0 | 477,244 | 91% | 85,103 | 18,639 |
| a day of work | 60 | 0 | 717,751 | 88% | 147,050 | 19,044 |
| 120 steps in one go | 121 | 0 | 1,737,170 | 93% | 282,655 | 22,345 |
| **All** | 373 | 0 | 4,306,291 | 87% | **936,115** | 22,345 |

Without the huge log: 922,836
