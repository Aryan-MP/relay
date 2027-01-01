# What a long session costs

Measured on 1 January 2027 with `npm run bench -- --v0 <checkout of v0.1.0>`, and again with `--look-back 4` and `--look-back 2`. Ten scripted sessions, a simulated prompt cache, one token = four characters. Cost: a cached token counts as 0.1, a new one as 1, a written one as 5. Read the numbers as a comparison, not as a bill.

With `--look-back 4`, the model needs an earlier file at every fourth step, and reads it again if Relay has dropped it.

### v0.1.0, its default (800)

| Session | Requests | Summaries | Outputs cleared | Tokens sent | From the cache | Tokens written | Largest request | Cost in new tokens |
|---|---|---|---|---|---|---|---|---|
| one small fix | 8 | 3 | 0 | 10,354 | 20% | 1,458 | 2,551 | **15,801** |
| a question | 4 | 1 | 0 | 7,952 | 0% | 578 | 5,552 | **10,842** |
| read 30 files | 60 | 29 | 0 | 368,613 | 8% | 12,664 | 8,288 | **406,128** |
| fix and test, 20 rounds | 80 | 39 | 0 | 96,622 | 40% | 17,344 | 1,680 | **148,321** |
| a long chat | 98 | 48 | 0 | 123,308 | 39% | 21,856 | 1,779 | **189,273** |
| noisy tests | 30 | 14 | 0 | 410,332 | 3% | 6,229 | 18,636 | **429,496** |
| one huge log | 8 | 3 | 0 | 2,220,592 | 0% | 1,453 | 758,268 | **2,226,014** |
| many searches | 80 | 39 | 0 | 144,797 | 27% | 17,184 | 2,912 | **195,696** |
| a day of work | 118 | 58 | 0 | 272,191 | 21% | 25,936 | 5,597 | **349,340** |
| 120 steps in one go | 240 | 119 | 0 | 362,641 | 33% | 51,764 | 2,284 | **512,712** |
| All | 726 | 353 | 0 | 4,017,402 | 9% | 156,466 | 758,268 | **4,483,623** |
| All, without the huge log | 718 | 350 | 0 | 1,796,810 | 19% | 155,013 | 18,636 | **2,257,609** |

### v0.1.0, same budget (32000)

| Session | Requests | Summaries | Outputs cleared | Tokens sent | From the cache | Tokens written | Largest request | Cost in new tokens |
|---|---|---|---|---|---|---|---|---|
| one small fix | 5 | 0 | 0 | 9,252 | 65% | 321 | 2,384 | **5,443** |
| a question | 3 | 0 | 0 | 7,558 | 20% | 199 | 5,225 | **7,171** |
| read 30 files | 34 | 3 | 0 | 679,707 | 67% | 2,784 | 33,608 | **280,750** |
| fix and test, 20 rounds | 41 | 0 | 0 | 283,502 | 94% | 2,524 | 13,339 | **56,967** |
| a long chat | 50 | 0 | 0 | 488,577 | 95% | 3,616 | 18,830 | **88,020** |
| noisy tests | 20 | 4 | 0 | 509,391 | 42% | 2,429 | 36,224 | **328,806** |
| one huge log | 7 | 2 | 0 | 2,220,181 | 0% | 1,074 | 758,268 | **2,223,132** |
| many searches | 41 | 0 | 0 | 694,464 | 95% | 2,364 | 29,419 | **112,082** |
| a day of work | 61 | 1 | 0 | 1,081,311 | 90% | 4,259 | 35,281 | **225,128** |
| 120 steps in one go | 122 | 1 | 0 | 2,031,941 | 95% | 6,806 | 35,204 | **336,819** |
| All | 384 | 11 | 0 | 8,005,884 | 62% | 26,376 | 758,268 | **3,664,318** |
| All, without the huge log | 377 | 9 | 0 | 5,785,703 | 86% | 25,302 | 36,224 | **1,441,186** |

### 1.0, budget 32000

| Session | Requests | Summaries | Outputs cleared | Tokens sent | From the cache | Tokens written | Largest request | Cost in new tokens |
|---|---|---|---|---|---|---|---|---|
| one small fix | 5 | 0 | 0 | 10,019 | 64% | 333 | 2,547 | **5,924** |
| a question | 3 | 0 | 0 | 8,004 | 21% | 207 | 5,383 | **7,541** |
| read 30 files | 31 | 0 | 29 | 339,760 | 66% | 1,884 | 18,965 | **147,810** |
| fix and test, 20 rounds | 41 | 0 | 0 | 291,039 | 94% | 2,624 | 13,572 | **58,783** |
| a long chat | 50 | 0 | 0 | 497,259 | 95% | 3,791 | 19,040 | **90,320** |
| noisy tests | 16 | 0 | 14 | 211,422 | 37% | 969 | 19,011 | **145,995** |
| one huge log | 5 | 0 | 0 | 37,356 | 72% | 331 | 9,519 | **14,934** |
| many searches | 41 | 0 | 14 | 477,244 | 91% | 2,364 | 18,639 | **96,923** |
| a day of work | 60 | 0 | 28 | 717,751 | 88% | 4,035 | 19,044 | **167,225** |
| 120 steps in one go | 121 | 0 | 97 | 1,737,170 | 93% | 7,185 | 22,345 | **318,580** |
| All | 373 | 0 | 182 | 4,327,024 | 87% | 23,723 | 22,345 | **1,054,036** |
| All, without the huge log | 368 | 0 | 182 | 4,289,668 | 87% | 23,392 | 22,345 | **1,039,102** |

### v0.1.0, its default (800), looking back every 4 steps

| Session | Requests | Summaries | Outputs cleared | Files read again | Tokens sent | From the cache | Tokens written | Largest request | Cost in new tokens |
|---|---|---|---|---|---|---|---|---|---|
| one small fix | 8 | 3 | 0 | 0 | 10,354 | 20% | 1,458 | 2,551 | **15,801** |
| a question | 4 | 1 | 0 | 0 | 7,952 | 0% | 578 | 5,552 | **10,842** |
| read 30 files | 76 | 37 | 0 | 8 | 470,100 | 8% | 16,120 | 8,288 | **517,522** |
| fix and test, 20 rounds | 80 | 39 | 0 | 0 | 96,622 | 40% | 17,344 | 1,680 | **148,321** |
| a long chat | 124 | 61 | 0 | 13 | 167,090 | 37% | 27,492 | 2,283 | **249,254** |
| noisy tests | 30 | 14 | 0 | 0 | 410,332 | 3% | 6,229 | 18,636 | **429,496** |
| one huge log | 8 | 3 | 0 | 0 | 2,220,592 | 0% | 1,453 | 758,268 | **2,226,014** |
| many searches | 80 | 39 | 0 | 0 | 144,797 | 27% | 17,184 | 2,912 | **195,696** |
| a day of work | 144 | 71 | 0 | 13 | 430,033 | 17% | 31,576 | 8,289 | **523,401** |
| 120 steps in one go | 314 | 156 | 0 | 37 | 487,311 | 33% | 67,822 | 2,284 | **683,573** |
| All | 868 | 424 | 0 | 71 | 4,445,183 | 10% | 187,256 | 758,268 | **4,999,921** |
| All, without the huge log | 860 | 421 | 0 | 71 | 2,224,591 | 19% | 185,803 | 18,636 | **2,773,907** |

### v0.1.0, same budget (32000), looking back every 4 steps

| Session | Requests | Summaries | Outputs cleared | Files read again | Tokens sent | From the cache | Tokens written | Largest request | Cost in new tokens |
|---|---|---|---|---|---|---|---|---|---|
| one small fix | 5 | 0 | 0 | 0 | 9,252 | 65% | 321 | 2,384 | **5,443** |
| a question | 3 | 0 | 0 | 0 | 7,558 | 20% | 199 | 5,225 | **7,171** |
| read 30 files | 37 | 3 | 0 | 3 | 769,659 | 70% | 2,940 | 33,610 | **300,404** |
| fix and test, 20 rounds | 41 | 0 | 0 | 0 | 283,502 | 94% | 2,524 | 13,339 | **56,967** |
| a long chat | 50 | 0 | 0 | 0 | 488,577 | 95% | 3,616 | 18,830 | **88,020** |
| noisy tests | 20 | 4 | 0 | 0 | 509,391 | 42% | 2,429 | 36,224 | **328,806** |
| one huge log | 7 | 2 | 0 | 0 | 2,220,181 | 0% | 1,074 | 758,268 | **2,223,132** |
| many searches | 41 | 0 | 0 | 0 | 694,464 | 95% | 2,364 | 29,419 | **112,082** |
| a day of work | 68 | 2 | 0 | 6 | 1,180,032 | 86% | 4,951 | 35,281 | **291,942** |
| 120 steps in one go | 124 | 1 | 0 | 2 | 2,108,347 | 95% | 6,912 | 35,204 | **346,363** |
| All | 396 | 12 | 0 | 11 | 8,270,963 | 62% | 27,330 | 758,268 | **3,760,330** |
| All, without the huge log | 389 | 10 | 0 | 11 | 6,050,782 | 85% | 26,256 | 36,224 | **1,537,198** |

### 1.0, budget 32000, looking back every 4 steps

| Session | Requests | Summaries | Outputs cleared | Files read again | Tokens sent | From the cache | Tokens written | Largest request | Cost in new tokens |
|---|---|---|---|---|---|---|---|---|---|
| one small fix | 5 | 0 | 0 | 0 | 10,019 | 64% | 333 | 2,547 | **5,924** |
| a question | 3 | 0 | 0 | 0 | 8,004 | 21% | 207 | 5,383 | **7,541** |
| read 30 files | 39 | 0 | 37 | 8 | 444,034 | 67% | 2,364 | 18,965 | **187,899** |
| fix and test, 20 rounds | 41 | 0 | 0 | 0 | 291,039 | 94% | 2,624 | 13,572 | **58,783** |
| a long chat | 50 | 0 | 0 | 0 | 497,259 | 95% | 3,791 | 19,040 | **90,320** |
| noisy tests | 16 | 0 | 14 | 0 | 211,422 | 37% | 969 | 19,011 | **145,995** |
| one huge log | 5 | 0 | 0 | 0 | 37,356 | 72% | 331 | 9,519 | **14,934** |
| many searches | 41 | 0 | 14 | 0 | 477,244 | 91% | 2,364 | 18,639 | **96,923** |
| a day of work | 67 | 0 | 37 | 7 | 819,218 | 87% | 4,455 | 19,092 | **203,055** |
| 120 steps in one go | 121 | 0 | 97 | 0 | 1,737,170 | 93% | 7,185 | 22,345 | **318,580** |
| All | 388 | 0 | 199 | 15 | 4,532,765 | 86% | 24,623 | 22,345 | **1,129,954** |
| All, without the huge log | 383 | 0 | 199 | 15 | 4,495,409 | 87% | 24,292 | 22,345 | **1,115,019** |

### v0.1.0, its default (800), looking back every 2 steps

| Session | Requests | Summaries | Outputs cleared | Files read again | Tokens sent | From the cache | Tokens written | Largest request | Cost in new tokens |
|---|---|---|---|---|---|---|---|---|---|
| one small fix | 8 | 3 | 0 | 0 | 10,354 | 20% | 1,458 | 2,551 | **15,801** |
| a question | 4 | 1 | 0 | 0 | 7,952 | 0% | 578 | 5,552 | **10,842** |
| read 30 files | 112 | 55 | 0 | 26 | 698,478 | 8% | 23,908 | 8,289 | **768,252** |
| fix and test, 20 rounds | 80 | 39 | 0 | 0 | 96,622 | 40% | 17,344 | 1,680 | **148,321** |
| a long chat | 140 | 69 | 0 | 21 | 193,370 | 36% | 30,962 | 2,283 | **285,511** |
| noisy tests | 30 | 14 | 0 | 0 | 410,332 | 3% | 6,229 | 18,636 | **429,496** |
| one huge log | 8 | 3 | 0 | 0 | 2,220,592 | 0% | 1,453 | 758,268 | **2,226,014** |
| many searches | 80 | 39 | 0 | 0 | 144,797 | 27% | 17,184 | 2,912 | **195,696** |
| a day of work | 148 | 73 | 0 | 15 | 462,514 | 16% | 32,444 | 8,289 | **558,379** |
| 120 steps in one go | 316 | 157 | 0 | 38 | 490,676 | 33% | 68,256 | 2,284 | **688,186** |
| All | 926 | 453 | 0 | 100 | 4,735,687 | 10% | 199,816 | 758,268 | **5,326,498** |
| All, without the huge log | 918 | 450 | 0 | 100 | 2,515,095 | 18% | 198,363 | 18,636 | **3,100,484** |

### v0.1.0, same budget (32000), looking back every 2 steps

| Session | Requests | Summaries | Outputs cleared | Files read again | Tokens sent | From the cache | Tokens written | Largest request | Cost in new tokens |
|---|---|---|---|---|---|---|---|---|---|
| one small fix | 5 | 0 | 0 | 0 | 9,252 | 65% | 321 | 2,384 | **5,443** |
| a question | 3 | 0 | 0 | 0 | 7,558 | 20% | 199 | 5,225 | **7,171** |
| read 30 files | 43 | 4 | 0 | 8 | 879,729 | 67% | 3,580 | 33,610 | **363,677** |
| fix and test, 20 rounds | 41 | 0 | 0 | 0 | 283,502 | 94% | 2,524 | 13,339 | **56,967** |
| a long chat | 50 | 0 | 0 | 0 | 488,577 | 95% | 3,616 | 18,830 | **88,020** |
| noisy tests | 20 | 4 | 0 | 0 | 509,391 | 42% | 2,429 | 36,224 | **328,806** |
| one huge log | 7 | 2 | 0 | 0 | 2,220,181 | 0% | 1,074 | 758,268 | **2,223,132** |
| many searches | 41 | 0 | 0 | 0 | 694,464 | 95% | 2,364 | 29,419 | **112,082** |
| a day of work | 68 | 2 | 0 | 6 | 1,200,142 | 86% | 4,951 | 35,281 | **293,735** |
| 120 steps in one go | 124 | 1 | 0 | 2 | 2,108,347 | 95% | 6,912 | 35,204 | **346,363** |
| All | 402 | 13 | 0 | 16 | 8,401,143 | 62% | 27,970 | 758,268 | **3,825,396** |
| All, without the huge log | 395 | 11 | 0 | 16 | 6,180,962 | 85% | 26,896 | 36,224 | **1,602,264** |

### 1.0, budget 32000, looking back every 2 steps

| Session | Requests | Summaries | Outputs cleared | Files read again | Tokens sent | From the cache | Tokens written | Largest request | Cost in new tokens |
|---|---|---|---|---|---|---|---|---|---|
| one small fix | 5 | 0 | 0 | 0 | 10,019 | 64% | 333 | 2,547 | **5,924** |
| a question | 3 | 0 | 0 | 0 | 8,004 | 21% | 207 | 5,383 | **7,541** |
| read 30 files | 55 | 0 | 53 | 24 | 650,224 | 68% | 3,324 | 18,965 | **268,022** |
| fix and test, 20 rounds | 41 | 0 | 0 | 0 | 291,039 | 94% | 2,624 | 13,572 | **58,783** |
| a long chat | 50 | 0 | 0 | 0 | 497,259 | 95% | 3,791 | 19,040 | **90,320** |
| noisy tests | 16 | 0 | 14 | 0 | 211,422 | 37% | 969 | 19,011 | **145,995** |
| one huge log | 5 | 0 | 0 | 0 | 37,356 | 72% | 331 | 9,519 | **14,934** |
| many searches | 41 | 0 | 14 | 0 | 477,244 | 91% | 2,364 | 18,639 | **96,923** |
| a day of work | 68 | 0 | 41 | 8 | 831,341 | 86% | 4,515 | 19,050 | **211,561** |
| 120 steps in one go | 121 | 0 | 97 | 0 | 1,737,170 | 93% | 7,185 | 22,345 | **318,580** |
| All | 405 | 0 | 219 | 32 | 4,751,078 | 86% | 25,643 | 22,345 | **1,218,583** |
| All, without the huge log | 400 | 0 | 219 | 32 | 4,713,722 | 86% | 25,312 | 22,345 | **1,203,648** |
