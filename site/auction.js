// ---------- The Trading Floor: slow auction startup board ----------
// The auction runs on League Tycoon, which has no public data feed, so this board runs
// on what the viewer logs here (one sale at a time or a pasted batch). The log lives in
// this browser only; Copy/Import moves it between devices or people.
//
// Prices (revamped 12-14 from The Boneyard's April 2026 startup auction, 12 teams, $500,
// 372 lots, cross-checked against DynastyProcess values from February and December 2026):
// - Plan $ is what the room is expected to pay. It is built from market value (the sites
//   average), because the Boneyard prices tracked market value almost linearly above
//   replacement (best fit: price ~ (value - replacement)^1.05). Each position gets half of
//   the over/underpay the Boneyard room showed (QB 0.84, RB 1.17, WR 0.95 of fit), with the
//   QB discount trimmed for 14-team superflex scarcity (28 starting QBs needed, not 24). TEs
//   went for 1.64x their (non-TE-premium) market value there because the room priced in the
//   1.75 TE catch; this league has the same TE scoring, so TE market value gets x1.35.
//   2nd-4th round picks get 0.9: they went cheap there and outperformed what was paid.
// - That value curve is blended 65/35 with Boneyard's actual price-by-rank curve, rescaled
//   to this league's $7,000 over 336 lots, so the shape (how fast prices fall off after the
//   stars, how many $1-$3 lots there are) comes from a real room, not only a formula.
// - Fair $ runs the same curve on our engine value for this league's scoring (superflex,
//   TE 1.75 per catch, WR 1, RB 0.5 + 0.5 per first down, 6 pt pass TD) with no market
//   adjustments. Edge = Fair $ - Plan $: positive means the room should let it go cheaper
//   than it is worth here.
// Each 2027 pick kicker (1.01-4.14) is valued at its slot's rookie value (1.01 = Jeremiah
// Smith). Once sales are logged, "Live $" rescales what's left to the money teams still have.

const TF = {
  name: "The Trading Floor",
  teams: 14, budget: 500, regular: 20, kickerSpots: 4, picks: 56, firstCap: 3,
  source: "league-7", // built league with the same scoring and superflex settings
  guide: "https://tradingfloorbylaws.netlify.app/auction.html",
  store: "tf.auction",
};
const TF_SPOTS = TF.regular + TF.kickerSpots;
// Boneyard startup auction, every winning price high to low ("price x count").
const TF_BONEYARD = "126,123,120,118,117x2,113x2,110,106,103x2,100,99x2,98,96,92,86,82,81,80,78,75,72,70x2,68,66,61,58,57,56,53x2,52,51x4,49,48,47x2,46x2,45x4,42x2,40x2,39,38,37,36x2,35x3,34x2,33x2,31x3,30x4,29x3,28,27x2,26x2,25,23,21x2,20,19,18x3,17x4,16x3,15x4,14x3,13x4,11x5,10x5,9x6,8x5,7x11,6x6,5x10,4x16,3x16,2x26,1x158"
  .split(",").flatMap((t) => { const [v, n] = t.split("x"); return Array(Number(n || 1)).fill(Number(v)); });
// Room habits: RB 1.085 (Boneyard at half strength). QB 0.97 and WR 1 (12-31 board check against
// KTC, RosterAudit and Villains: the Boneyard QB/WR discounts left QBs and WRs ~4-9% under all
// three in a superflex room). TE premium 1.2, plus up to teTop more for the best TEs (TE 1.75
// pays most for the highest-volume TEs; a flat 1.35 left the TE2-TE20 range ~17% over all
// three). 14-team scarcity is applied on top (tfScarcity).
// Dynasty Villains' startup auction (League Tycoon, Sept 2026): 14 teams, $1,000 each, 30 spots,
// 56 kickers standing in for the 2027 rookie picks. Read off Derek's draft-board picture; the
// 420 prices add to $13,998. No team names are kept, only what each player or pick sold for.
// ratio = DynastyProcess superflex value on 2026-12-25 / on 2026-08-28 (from that repo's git
// history; value read at each date's ECR on one scale). Villains prices follow DP value^0.82
// (fit over 183 players at $5+, r = 0.93), so a price today = paid x ratio^0.82, rescaled to
// TF's money. Picks: the kickers are matched to picks by price (highest = 1.01), an assumption,
// since the board doesn't say which kicker was which pick; their ratio is DP's Early/Mid/Late
// pick value for that round. Scoring: Villains is full PPR (RB 1.25, TE 2.0 per catch, no
// first-down bonus), so each player's third field is his points per game in TF scoring over
// Villains scoring (both from this site's builds), divided by the median of those ratios and
// held to 0.75-1.25; prices move by it to the same 0.82 power. Villains has 14 teams like TF, so its curve gets more weight than
// The Boneyard's 12-team one.
const TF_VILLAINS = {
  players: "4943:84:0.87:1.04;8183:131:1.23:1.07;5870:39:0.73:0.94;11563:151:0.61:1.02;4881:206:0.79:1.06;11560:250:1.06:1.04;6904:167:0.82:1.04;12507:170:0.51:0.90;11586:15:3.91:0.97;9509:261:1.02:0.92;9221:323:1.01:0.96;8150:69:0.82:0.90;12534:21:1.29:0.97;6813:141:0.96:0.90;6790:51:1.71:0.90;12469:5:1.51:0.82;8151:88:1.74:0.96;5892:50:0.35:0.84;11584:53:1.13:0.93;8132:5:1.35:0.91;7543:50:0.62:0.85;6794:171:0.94:1.04;9493:228:0.94:1.03;8112:132:0.98:1.02;4983:36:0.96:1.04;7564:261:0.95:1.04;7547:191:1.0:1.05;7569:60:0.87:1.04;11631:73:0.57:1.05;9488:231:1.04:1.08;8144:56:1.02:1.02;2133:15:0.87:1.04;11628:46:0.26:1.04;13274:6:3.15:1.03;11620:83:1.03:1.04;12508:178:0.55:1.02;6770:221:1.06:1.05;7523:171:1.11:1.03;6797:206:0.66:0.99;11564:260:0.99:1.00;11566:244:0.8:1.00;4984:250:1.0:1.01;8138:140:1.11:0.98;12529:74:0.36:0.86;12527:235:0.95:0.86;12481:70:0.58:0.91;4034:94:1.08:0.94;8228:39:1.79:0.91;13287:224:0.77:0.83;3198:41:0.53:0.91;7611:14:1.15:0.88;9226:178:0.9:0.82;7594:31:4.52:0.95;4866:67:0.36:0.93;4199:6:1.63:0.88;12512:81:0.74:0.86;8137:80:0.93:1.03;11632:173:1.03:1.03;6801:49:1.17:1.03;6786:156:1.06:1.04;5859:81:0.58:1.01;12526:130:1.01:1.04;9997:89:1.23:1.06;7526:41:0.52:1.03;12519:82:1.08:1.07;8148:44:1.06:1.05;11635:58:0.64:1.03;8146:69:0.86:1.03;7525:66:0.98:1.09;9756:26:0.87:1.04;9500:22:1.12:1.02;12514:131:0.65:1.03;5872:1:2.42:1.08;2216:25:0.84:1.02;13294:59:0.69:1.04;11637:2:3.55:1.04;5045:14:0.27:1.03;8110:25:0.32:1.00;7002:5:0.86:0.98;12517:180:0.86:0.98;11604:292:1.03:0.98;8131:35:2.22:1.00;8130:212:0.97:0.98;9484:95:0.46:0.97;3214:8:0.71:0.97;10229:57:0.55:1.04;12490:67:2.79:0.92;10236:16:1.04:0.98;12533:20:1.17:0.93;13330:50:0.9:0.98;1466:16:1.03:0.98;6806:20:0.31:0.87;11603:5:0.77:0.97;10859:41:1.01:0.98;5001:6:0.53:0.98;11624:14:0.6:1.03;9482:1:6.26:0.96;5850:82:0.47:0.89;12489:20:0.73:0.85;7828:1:0.86:0.97;4217:30:1.11:1.01;8676:3:0.65:1.02;8121:6:0.74:1.04;11571:1:0.95:;7021:16:0.78:0.82;5927:41:0.35:1.03;13279:68:1.12:1.06;8142:48:0.51:0.99;9487:30:2.99:1.07;10222:9:0.37:1.05;8167:29:2.0:1.08;8126:13:0.37:1.04;5022:10:0.48:0.98;12506:81:1.08:0.98;6865:1:1.46:0.96;5844:7:3.51:0.98;4066:2:0.72:0.97;12518:196:0.88:0.97;7553:96:0.5:1.00;7588:51:1.67:0.91;7567:10:0.72:0.88;9224:81:0.56:0.82;10232:16:1.39:1.02;8155:81:0.79:0.89;13281:73:0.91:1.02;5012:12:0.23:0.96;13286:66:0.49:0.84;9508:4:0.86:0.75;6826:2:0.49:0.98;8180:8:0.35:;8408:5:0.95:0.93;8210:23:1.45:0.96;8111:3:0.68:0.96;5967:20:1.84:0.91;13349:32:0.64:0.95;11625:1:2.87:1.05;11610:1:4.4:1.02;13298:20:1.58:1.07;8172:9:0.43:0.96;7600:3:2.08:0.99;4017:10:2.67:1.02;11592:1:0.5:0.97;6768:10:0.06:;421:51:0.49:1.02;9758:91:1.74:1.05;13269:114:1.13:1.07;4892:74:0.53:0.99;12521:4:0.24:;11618:3:0.29:1.04;12487:2:1.48:1.00;9228:50:3.27:1.09;6819:12:0.34:1.03;13413:1:0.92:1.04;11559:10:2.02:0.97;10219:6:1.06:0.99;13417:7:2.07:0.96;3257:7:1.8:1.01;9754:15:0.39:1.09;13302:1:1.98:;4981:1:0.28:;5906:1:1.1:0.97;12474:6:0.99:0.85;8225:1:1.5:0.98;12493:57:0.45:0.99;9480:30:0.82:0.97;3294:129:0.89:1.04;3163:134:0.97:1.06;5849:93:0.5:0.99;6804:110:1.23:1.07;12545:150:1.49:1.00;4046:165:0.96:1.04;11583:32:0.39:0.89;12522:100:1.68:1.04;11597:1:0.23:;96:19:0.0:1.05;1373:5:0.92:1.07;11581:1:0.82:0.84;5846:19:0.59:1.03;8161:60:0.56:1.02;8119:1:2.69:1.03;4035:3:0.87:0.83;4993:3:1.49:1.00;5947:10:0.72:1.02;13293:4:1.17:1.00;13307:1:3.99:1.00;11834:1:3.39:1.04;7571:1:1.27:1.07;10213:2:6.48:1.04;11646:13:2.89:1.05;12503:1:0.31:;7049:2:0.27:;4147:1:2.87:0.94;12455:1:0.6:;8136:11:0.75:0.86;2449:2:1.54:1.04;11256:1:51.67:0.82;3321:1:0.68:0.99;12495:1:5.95:0.89;8134:4:1.24:1.04;11783:2:3.54:1.03;13282:1:2.0:0.98;13296:1:9.32:1.06;9479:1:4.54:0.99;12718:1:5.79:1.02;13346:17:2.1:1.06;7090:1:0.49:0.99;9757:1:1.69:0.83;12492:1:4.39:1.04;7528:1:0.21:;11577:1:3.16:0.85;9753:18:2.27:0.91;12483:1:0.99:1.03;11579:1:2.56:0.98;13420:1:0.84:;13317:3:1.81:1.05;11655:7:0.5:0.92;4033:3:0.54:0.96;4037:9:0.33:1.01;7694:1:24.0:1.01;12509:4:1.31:1.03;12498:2:1.72:0.99;13311:9:2.17:1.02;12524:8:1.93:1.04;12501:14:8.85:1.03;13434:1:0.33:;11629:1:1.06:1.02;5995:1:2.86:0.87;6783:3:0.51:1.02;4039:2:0.64:1.04;9504:2:0.58:1.09;12502:7:1.03:0.97;10226:1:0.54:1.01;11650:1:0.26:;13301:8:2.86:1.03;9501:1:4.35:1.04;8147:1:0.4:1.04;13285:9:3.73:1.02;13276:17:1.37:1.04;12499:1:1.2:1.02;13329:1:0.51:;12547:1:0.75:1.05;12535:1:0.97:1.02;11576:2:6.31:0.92;8188:1:0.95:1.02;9486:1:1.51:1.01;13421:3:4.26:1.00;12505:1:0.77:;13278:2:0.89:;2306:1:25.0:0.97;9225:3:0.63:0.83;13477:1:2.98:;11647:1:1.58:0.86;13411:1:0.46:;5854:1:1.5:1.13;11575:1:1.8:;8205:5:0.3:0.90;8698:2:0.5:0.95;7527:2:0.83:0.90;6803:3:0.36:;12540:1:0.98:1.04;11638:13:0.66:;13400:4:0.07:;13533:1:2.0:;12738:1:1.0:;9502:2:2.43:1.05;9481:1:0.5:;11569:1:0.12:;12471:1:0.71:;12500:1:0.06:;11199:1:0.37:;13288:9:0.61:;13320:5:0.41:1.02;1166:5:4.98:1.02;13275:32:1.02:;11435:1:1.97:0.92;9511:5:0.52:0.78;8917:1:0.19:1.02;11627:2:0.31:1.02;13305:6:2.38:0.90;9506:1:0.61:1.00;12485:1:0.55:1.00;12457:2:0.1:;12536:2:0.74:1.02;9494:1:0.73:;6039:1:2.1:0.80;13337:6:3.94:0.94;8135:1:6.6:1.04;13270:1:0.67:;13345:24:5.63:0.90;8800:1:0.44:;12497:2:0.38:;13272:7:0.59:0.94;12544:1:0.25:;7585:1:1.0:;4137:1:0.4:0.89;13414:3:5.13:0.93;11643:1:0.9:;8117:2:0.31:1.03;13289:4:0.03:;13429:1:0.17:;4950:1:0.33:0.99;12467:3:0.71:;7587:1:0.23:;11370:1:0.71:0.83;12504:2:2.23:0.92;6136:1:1.0:;13402:1:0.28:;13268:4:0.25:;12511:1:0.06:;13403:1:1.0:;11565:5:4.07:1.01;12476:1:0.08:;11589:1:0.61:;12510:2:1.53:;13404:1:0.09:;12470:1:0.67:;11557:1:46.0:1.06;12484:12:0.75:;9229:2:2.25:0.98;13353:3:0.7:;13347:6:0.24:;13419:1:0.67:;7591:1:0.86:;11600:1:0.31:;13380:1:0.29:;13405:5:0.36:;11616:1:1.5:;12543:1:0.5:;12048:1:1.0:0.79;13423:2:0.26:;13408:1:0.48:;13319:3:0.96:;13335:1:0.09:;4464:1:0.5:;8143:1:0.12:;13424:1:4.06:1.00;8116:1:2.0:0.75;9230:2:1.0:0.97;13333:1:0.33:;7610:1:1.0:;13324:1:1.85:0.97;13306:1:0.1:;9505:1::;13303:1:0.75:0.96;13416:1:0.29:",
  kickers: "209,169,131,111,97,81,66,58,53,40,38,31,25,20,16,12,11,11,10,10,9,6,4,3,3,3,3,3,3,2,2,2,2,2,2,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1",
  pickRatio: "1.18,1.18,1.18,1.18,1.23,1.23,1.23,1.23,1.23,1.23,1.26,1.26,1.26,1.26,1.29,1.29,1.29,1.29,1.3,1.3,1.3,1.3,1.3,1.3,1.31,1.31,1.31,1.31,1.31,1.31,1.31,1.31,1.3,1.3,1.3,1.3,1.3,1.3,1.28,1.28,1.28,1.28,1.24,1.24,1.24,1.24,1.21,1.21,1.21,1.21,1.21,1.21,1.27,1.27,1.27,1.27",
  curve: "323,292,261,261,260,250,250,244,235,231,228,224,221,212,209,206,206,196,191,180,178,178,173,171,171,170,169,167,165,156,151,150,141,140,134,132,131,131,131,130,129,114,111,110,100,97,96,95,94,93,91,89,88,84,83,82,82,81,81,81,81,81,81,80,74,74,73,73,70,69,69,68,67,67,66,66,66,60,60,59,58,58,57,57,56,53,53,51,51,51,50,50,50,50,49,48,46,44,41,41,41,41,40,39,39,38,36,35,32,32,32,31,31,30,30,30,29,26,25,25,25,24,23,22,21,20,20,20,20,20,20,19,19,18,17,17,16,16,16,16,16,15,15,15,14,14,14,14,13,13,13,12,12,12,12,11,11,11,10,10,10,10,10,10,10,10,9,9,9,9,9,9,9,8,8,8,8,7,7,7,7,7,7,6,6,6,6,6,6,6,6,6,6,6,5,5,5,5,5,5,5,5,5,5,5,5,4,4,4,4,4,4,4,4,4,3,3,3,3,3,3,3,3,3,3,3,3,3,3,3,3,3,3,3,3,3,3,3,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,2,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1,1",
  exp: 0.82, curveWeight: 0.6, playerWeight: 0.2, pickWeight: 0.35,
};
const TF_CURVE = { power: 1.05, blend: 0.35, pos: { QB: 0.97, RB: 1.085, WR: 1, TE: 1.2, PICK: 1 }, teTop: 0.15, latePicks: 0.9 };
// Dynasty Mirage's startup (12 teams, same scoring and starters, drafted Oct-Nov 2026) as a
// second, recent market signal. It was a shotgun start with 2026 still to win, so win-now
// veterans went early: its weight falls with age (30% at 25 and under, 20% at 26-28,
// 10% at 29+). Kickers there were 2027 picks (the Nth kicker = pick N of 48).
const TF_MIRAGE_DRAFT = "1420817566355443712";
const tfAdpWeight = (a) => (a.kind === "pick" ? 0.25 : (a.age || 30) <= 25 ? 0.3 : a.age <= 28 ? 0.2 : 0.1);
// Fair $ blend: current engine value (dynasty, multi-year) and 2027 production over a
// 14-team replacement, mapped by rank onto the value scale.
const TF_FAIR_2027 = 0.3;
let tfMirage = null;
// KeepTradeCut board pasted by the user (crowdsourced superflex values). Kept in this
// browser only, never in the repo. It counts TF_KTC.weight of Plan $ the day it's pasted,
// fading to nothing after TF_KTC.days, so an old paste can't go stale in the prices.
const TF_KTC = { store: "tf-ktc-board", devyStore: "tf-ktc-devy", weight: 0.4, days: 30, devyGamma: 0.67 };
// Room model (12-31, Derek: "a much more in-depth formula"). With a KTC board pasted (under 30
// days old), every price comes from a model of how a real auction room turns value into money,
// fitted on Dynasty Villains' startup auction (Sept 2026, 14 teams, $1,000, 344 players and 56
// pick kickers): each sale against that player's DynastyProcess superflex value at the time
// (Aug 28 scrape), with a price curve per position (rooms pay up faster for elite WRs and TEs,
// slower for QBs and RBs) and an age term (22: 1.17x, 28: 0.90x, 31: 0.85x value).
// Held out 5-fold, it misses $10+ sales by a median 20.7% ($10) and $150+ sales by 9.7%, vs
// 30% ($16) and 20% for one value curve (the PR #120 shape). Half its misses fall inside the
// ranges below (actual/predicted 25th-75th percentile by price band).
// Today: value = KTC 50% / DP 25% / RosterAudit 25% (log blend, KTC and RA read onto DP's scale
// by rank), times each player's TF/Villains scoring ratio (TF_VILLAINS; position median when he
// wasn't in Villains), so Villains' TE 2.0 a catch isn't carried over. Then two scale factors
// (money and value) are solved so the 336 lots add to $7,000 and a 2028 Mid 1st (12-30 sales)
// costs $40.
const TF_ROOM = { anchor: "2028 Mid 1st", price: 32.5, c: 2.5723, f: 16.48,
  k: { QB: 0.8380, RB: 0.8531, WR: 1.0686, TE: 1.0260, PICK: 1.1531 },
  m: { QB: 14.571, RB: 13.009, WR: 1, TE: 3.011, PICK: 0.818 },
  age: [-0.04327, 0.002605], weights: { ktc: 0.5, dp: 0.25, ra: 0.25 }, kvWeights: { ktc: 0.98, dp: 0.01, ra: 0.01 },
  range: [[100, 0.79, 1.1], [40, 0.76, 1.09], [10, 0.66, 1.26]], nudge: 0.07,
  // trade: Derek 12-31 "a 2028 first for $40 was a steal", so the anchor is $32.50 (his $30-35).
  guard: { e: 1.5, lo: 0.85, hi: 1.2 },
  trade: { low: 0.35, kb: 0.7, ka: 1, news: 0, pos: { QB: 1.1, RB: 1.03, WR: 0.96, TE: 0.95 } } };
// How each player has traded against KTC peers (same KTC value, +-15%) in December's public
// superflex trades (61,745 two-team trades, Dec 1-31 2026, 10-16 teams; Derek: November doesn't count).
// The newest weeks count most (half-life 14 days), and a player with few trades is pulled toward his
// KTC value (weight n / (n + 20)). Trades are valued at today's KTC: on the last week of trades that
// predicted better (3.0-3.3% median miss) than valuing each at its own week (4.0%). Players with 10+
// trades and gaps of 2%+.
// TF_TRADE_DEV_PICKS: the same for pick groups; 2027 picks and the 2028 Mid 1st anchor use it.
// The board as last priced with a KTC paste (2026-12-31): dollar prices only, so the tab shows the
// same board with no paste. A fresh KTC paste reprices everything; picks are listed 1.01 to 4.14.
const TF_SAVED = { date: "2027-01-01", players: {"Brock Bowers":172.1,"Josh Allen":169.1,"Caleb Williams":164.6,"Jaxon Smith-Njigba":160.2,"Jahmyr Gibbs":160.2,"Trey McBride":152.5,"Ja'Marr Chase":146,"Bijan Robinson":146,"Joe Burrow":132.6,"Brock Purdy":119.3,"Drake Maye":104.7,"Amon-Ra St. Brown":98.7,"CeeDee Lamb":88.4,"Trevor Lawrence":82.9,"Malik Nabers":78.8,"Justin Jefferson":77.1,"Kenneth Walker III":75,"Puka Nacua":72.3,"Jordan Love":69.8,"Lamar Jackson":66.4,"Fernando Mendoza":65.1,"Jeremiyah Love":63.1,"Ashton Jeanty":60.7,"Carnell Tate":59,"C.J. Stroud":55.5,"Jayden Daniels":55.2,"Patrick Mahomes":55.1,"Drake London":54.4,"Matthew Golden":54,"James Cook III":53.8,"Colston Loveland":53.4,"Bryce Young":52,"Tetairoa McMillan":51.4,"Harold Fannin Jr.":50.9,"Zay Flowers":50.4,"Chris Olave":48.8,"Cam Ward":48.5,"Parker Washington":48,"Luther Burden III":47.6,"Tyler Warren":47.4,"Jaxson Dart":47.2,"De'Von Achane":46.4,"Christian Watson":45.5,"Isaiah Likely":45.3,"George Pickens":44.3,"Dak Prescott":42.7,"Tee Higgins":41.4,"Garrett Wilson":41.1,"Christian McCaffrey":40.9,"Jonathan Taylor":40.8,"Chuba Hubbard":40.8,"Sam LaPorta":39.7,"Justin Herbert":39.3,"Jordyn Tyson":39.2,"KC Concepcion Jr.":39,"Jonah Coleman":38.8,"Bhayshul Tuten":38.2,"Jared Goff":37.6,"Nico Collins":37.2,"Rome Odunze":36.3,"Blake Corum":35.7,"Omarion Hampton":33.9,"Javonte Williams":32.5,"DeVonta Smith":32.3,"Bo Nix":32.1,"Jalen Hurts":29.8,"Emeka Egbuka":29.2,"Jameson Williams":28.9,"Makai Lemon":28.8,"Breece Hall":28.5,"Ladd McConkey":27.2,"Denzel Boston":27.2,"Quinshon Judkins":27.1,"Kenyon Sadiq":26.8,"D'Andre Swift":26.8,"George Kittle":26.6,"Tucker Kraft":25.9,"Omar Cooper Jr.":25.2,"Pat Bryant":25,"Emmett Johnson":24.7,"Zach Charbonnet":24.4,"Tyler Shough":24.1,"Antonio Williams":22.9,"Jadarian Price":22.8,"Chase Brown":22.7,"Jalen Coker":22.5,"Braelon Allen":22.4,"Michael Wilson":20.9,"Kyren Williams":20.6,"Sam Darnold":19.8,"Cam Skattebo":19.6,"Kyle Monangai":19.2,"Josh Downs":19.1,"Jaylen Warren":19.1,"Rashee Rice":18.9,"Dalton Kincaid":18,"T.J. Hockenson":17.6,"Kyle Pitts Sr.":17.1,"Caleb Douglas":16.9,"Saquon Barkley":16.6,"Baker Mayfield":16.4,"Jordan Addison":16.3,"J.J. McCarthy":16.3,"Shedeur Sanders":16.3,"Eli Raridon":16.1,"Ty Simpson":16,"DJ Moore":15.8,"Tony Pollard":15.4,"Brenton Strange":15.2,"Eli Stowers":15,"TreVeyon Henderson":14.6,"Ollie Gordon II":14.6,"Germie Bernard":14.5,"Terrance Ferguson":14.2,"Rhamondre Stevenson":13.9,"RJ Harvey":13.8,"Josh Jacobs":13.6,"De'Zhaun Stribling":13.6,"Michael Mayer":13.5,"Marvin Harrison Jr.":13.1,"Kaelon Black":13,"Anthony Richardson Sr.":12.9,"Derrick Henry":12.9,"Travis Etienne Jr.":12.9,"Malachi Fields":12.3,"Jaylen Waddle":12.3,"AJ Barner":12,"Khalil Shakir":11.7,"Jacory Croskey-Merritt":11.6,"Travis Kelce":11.5,"Ted Hurst III":11.5,"Mike Evans":10.7,"Alec Pierce":10.5,"Mason Taylor":10.4,"Dylan Sampson":10.3,"Ja'Kobi Lane":9.9,"A.J. Brown":9.4,"Sean Tucker":9.3,"Adonai Mitchell":9.3,"Malik Willis":9.3,"Chris Bell":9.2,"Gunnar Helm":9.1,"Matthew Stafford":8.8,"Kirk Cousins":8.4,"Mike Washington Jr.":8.4,"Oronde Gadsden":8,"Jonathon Brooks":7.8,"Brian Thomas Jr.":7.7,"Pat Freiermuth":7.7,"Jayden Higgins":7.6,"Davante Adams":7.6,"Jake Ferguson":7.5,"Seth McGowan":6.9,"Harrison Wallace III":6.7,"Jakobi Meyers":6.5,"Elic Ayomanor":6.5,"Joe Milton":6.1,"Tyler Allgeier":5.9,"Tre Tucker":5.9,"Woody Marks":5.7,"Mac Jones":5.7,"Ricky Pearsall":4.7,"Xavier Worthy":4.7,"Michael Penix Jr.":4.7,"Jayden Reed":4.6,"DK Metcalf":4.3,"Josh Cameron":4.3,"Max Klare":4,"Carson Beck":3.9,"Malik Washington":3.9,"Quentin Johnston":3.5,"Jordan Mason":3.4,"Tank Dell":3.4,"Wan'Dale Robinson":3.3,"Juwan Johnson":3,"Chig Okonkwo":2.8,"Kenny Gainwell":2.8,"Tre' Harris":2.7,"Romeo Doubs":2.5,"Hunter Henry":2.2,"Deebo Samuel Sr.":2.2,"Cyrus Allen":2,"Darnell Washington":2,"Stefon Diggs":1,"Dallas Goedert":1,"Kyler Murray":1,"David Montgomery":1,"Aaron Jones Sr.":1,"Mark Andrews":1,"Geno Smith":1,"Keenan Allen":1,"Jacoby Brissett":1,"Cade Otton":1,"Rico Dowdle":1,"Dalton Schultz":1,"Darren Waller":1,"Courtland Sutton":1,"Devaughn Vele":1,"Daniel Jones":1,"Ryan Flournoy":1,"Mike Gesicki":1,"Tommy Tremble":1,"Konata Mumpfield":1,"J.K. Dobbins":1,"Brian Robinson Jr.":1,"Isaac TeSlaa":1,"Jaylin Noel":1,"Keon Coleman":1,"Michael Pittman Jr.":1,"Dontayvion Wicks":1,"Chris Godwin Jr.":1,"Brandon Aiyuk":1,"DeMario Douglas":1,"Zachariah Branch":1,"Tank Bigsby":1,"Nicholas Singleton":1,"Chris Rodriguez Jr.":1,"Colby Parkinson":1,"Tyrone Tracy Jr.":1,"Xavier Hutchinson":1,"Rashid Shaheed":1,"Chimere Dike":1,"Greg Dulcich":1,"Emanuel Wilson":1,"Tyjae Spears":1,"Justice Hill":1,"Rachaad White":1,"Spencer Rattler":1,"Raheim Sanders":1,"Jerry Jeudy":1,"Kaleb Johnson":1,"Jack Bech":1,"Jalen McMillan":1,"Kayshon Boutte":1,"Samaje Perine":1,"Evan Engram":1,"Kimani Vidal":1,"Roman Wilson":1,"David Njoku":1,"Sione Vaki":1,"Jalen Milroe":1,"Matt Hibner":1,"Kedon Slovis":1,"Troy Franklin":1,"Reggie Virgil":1,"Jaylen Wright":1,"Drew Allar":1,"Drew Lock":1,"Tyler Higbee":1,"Keaton Mitchell":1,"Audric Estime":1,"Savion Williams":1,"Treylon Burks":1,"Tory Horton":1,"Jalon Daniels":1,"Chris Brazzell II":1,"Oscar Delp":1,"Elijah Sarratt":1,"Darius Cooper":1,"Zavion Thomas":1,"Skyler Bell":1,"Cade Klubnik":1,"Kevin Coleman Jr.":1,"Elijah Arroyo":1,"Kaytron Allen":1,"Kyle Williams":1,"Zonovan Knight":1,"Nate Boerkircher":1,"Corey Kiner":1,"Sam Roush":1,"Jordan Watkins":1,"Will Shipley":1,"Josh Cuevas":1,"Cole Kmet":1,"Tez Johnson":1,"Demond Claiborne":1,"Noah Gray":1,"Theo Johnson":1,"Ben Sinnott":1,"Jaylin Lane":1},
  picks: [98.7, 59.4, 57, 52.2, 41.8, 41, 41, 40.1, 37.7, 35.3, 35.3, 35.2, 33.8, 29.3, 27.4, 24, 22.4, 20.9, 18.6, 18, 16.6, 16.2, 16, 16, 13.7, 13.2, 12.7, 10.3, 8.3, 5.4, 2.6, 1.9, 1.9, 1.7, 1.7, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1] };
// News read (2026-12-31): open news, injury reports and dynasty columns for the 183 players priced $2+
// (research notes in the project files). UP = role, production or market heading up since the KTC
// paste; DOWN = injury, lost role, age or contract trouble. Sized by the evidence: 15% for a clear
// change (a breakout into a lead role, a season-ending or repeat injury, a lost job), 7% for most, 3%
// for mild notes.
const TF_NEWS = {"Puka Nacua": -0.15, "Lamar Jackson": -0.07, "Fernando Mendoza": 0.07, "Tetairoa McMillan": 0.07, "Bryce Young": 0.07, "Cam Ward": 0.07, "Parker Washington": -0.07, "Chuba Hubbard": 0.07, "Jordyn Tyson": -0.07, "Rome Odunze": 0.07, "Kenyon Sadiq": -0.03, "Jameson Williams": 0.07, "Kyren Williams": -0.15, "Braelon Allen": 0.03, "J.J. McCarthy": -0.07, "Shedeur Sanders": 0.07, "Alec Pierce": 0.07, "Harrison Wallace III": 0.03, "Colston Loveland": -0.07, "Matthew Golden": 0.07, "James Cook III": 0.07, "Jonathan Taylor": -0.07, "KC Concepcion Jr.": 0.07, "Omar Cooper Jr.": -0.07, "Jadarian Price": -0.15, "Rashee Rice": -0.07, "TreVeyon Henderson": -0.15, "Caleb Douglas": 0.07, "Travis Etienne Jr.": -0.07, "Travis Kelce": -0.07, "Chig Okonkwo": -0.07, "Malik Willis": -0.15, "Jacory Croskey-Merritt": 0.07, "Mac Jones": 0.07, "Pat Bryant": 0.15, "Joe Burrow": -0.07, "Trevor Lawrence": -0.07, "Carnell Tate": 0.07, "Harold Fannin Jr.": 0.07, "Chris Olave": 0.07, "Dak Prescott": 0.07, "Nico Collins": -0.07, "Blake Corum": 0.15, "Breece Hall": -0.07, "Tucker Kraft": -0.15, "Emmett Johnson": -0.07, "Tyler Shough": -0.03, "Chase Brown": -0.07, "Michael Wilson": -0.07, "Baker Mayfield": 0.07, "Eli Stowers": -0.07, "RJ Harvey": 0.03, "Derrick Henry": -0.07, "Marvin Harrison Jr.": 0.07, "Khalil Shakir": 0.07, "Michael Penix Jr.": -0.07, "Mike Evans": -0.07, "Davante Adams": -0.07, "Ted Hurst III": 0.15, "Spencer Rattler": 0.03, "Elic Ayomanor": 0.03, "Jakobi Meyers": 0.03, "Quentin Johnston": 0.03, "Stefon Diggs": -0.15, "Deebo Samuel Sr.": -0.15, "Xavier Worthy": -0.15, "Aaron Jones Sr.": -0.15, "Tre' Harris": -0.03, "Ricky Pearsall": -0.03, "Geno Smith": -0.03, "Tre Tucker": -0.03, "Jordan Mason": -0.03};
const TF_TRADE_DEV = {"Jahmyr Gibbs": 0.96, "Jaxon Smith-Njigba": 0.95, "Josh Allen": 0.98, "Brock Purdy": 0.97, "Amon-Ra St. Brown": 0.97, "Malik Nabers": 0.97, "Puka Nacua": 0.96, "Trevor Lawrence": 0.98, "Carnell Tate": 0.97, "Matthew Golden": 0.97, "Tetairoa McMillan": 0.96, "Fernando Mendoza": 0.98, "Parker Washington": 0.98, "Colston Loveland": 0.97, "Harold Fannin": 0.97, "Jonathan Taylor": 1.02, "Christian McCaffrey": 1.03, "Dak Prescott": 1.04, "Justin Herbert": 1.02, "Jared Goff": 1.04, "Javonte Williams": 1.03, "Bo Nix": 1.04, "D'Andre Swift": 1.02, "Jalen Hurts": 1.03, "Emmett Johnson": 0.96, "Antonio Williams": 0.98, "Michael Wilson": 0.97, "Kyle Monangai": 0.97, "Josh Downs": 0.97, "Caleb Douglas": 0.95, "Eli Raridon": 0.95, "Jordan Addison": 0.97, "Bucky Irving": 1.05, "Shedeur Sanders": 0.97, "Ollie Gordon II": 0.97, "Terrance Ferguson": 0.95, "De'Zhaun Stribling": 0.96, "Baker Mayfield": 1.03, "Brenton Strange": 0.97, "Germie Bernard": 0.96, "Eli Stowers": 0.98, "Malachi Fields": 0.97, "Josh Jacobs": 1.04, "Derrick Henry": 1.03, "Michael Mayer": 0.95, "Travis Etienne": 1.04, "AJ Barner": 0.97, "Khalil Shakir": 1.02, "Ja'Kobi Lane": 0.98, "Dylan Sampson": 0.98, "Adonai Mitchell": 0.96, "Mason Taylor": 0.95, "A.J. Brown": 1.02, "Chris Bell": 0.98, "Jayden Higgins": 0.97, "Mike Washington Jr.": 0.98, "Matthew Stafford": 1.03, "Oronde Gadsden": 0.96, "Kirk Cousins": 1.04, "Jake Ferguson": 0.96, "Seth McGowan": 0.97, "Woody Marks": 1.02, "Xavier Worthy": 0.95, "Michael Penix Jr.": 1.02, "Max Klare": 0.95, "DK Metcalf": 1.03, "Malik Washington": 0.96, "Tank Dell": 0.98, "Cyrus Allen": 0.97, "Darnell Washington": 0.95, "Stefon Diggs": 1.04, "Jack Bech": 0.97, "Jalen McMillan": 0.98, "Drew Allar": 1.06, "Roman Wilson": 0.92, "Tank Bigsby": 1.03, "David Montgomery": 1.04, "Nicholas Singleton": 1.02, "Tommy Tremble": 1.05, "Chris Rodriguez": 1.05, "Geno Smith": 1.08, "Aaron Jones": 1.05, "Brian Robinson": 1.06, "Justice Hill": 1.03, "Zavion Thomas": 0.97, "Greg Dulcich": 1.03, "Colby Parkinson": 1.02, "Kevin Coleman": 0.93, "Jalon Daniels": 0.95, "Spencer Rattler": 1.06, "Cole Kmet": 0.95, "Audric Estime": 1.04, "Oscar Delp": 0.95, "Tyjae Spears": 0.98, "Kedon Slovis": 1.02, "Keaton Mitchell": 0.96, "Troy Franklin": 0.95, "Michael Pittman": 1.03, "Rachaad White": 0.97, "Elijah Sarratt": 0.97, "Kyle Williams": 0.96, "Jacoby Brissett": 1.06, "Ben Sinnott": 0.93, "Emanuel Wilson": 1.05, "Noah Gray": 0.96, "Tyler Higbee": 1.02, "Sione Vaki": 1.05, "Treylon Burks": 0.97, "Cade Klubnik": 1.06, "Travis Hunter": 1.04, "Tez Johnson": 0.93, "Kaleb Johnson": 0.97, "Daniel Jones": 1.08, "Brandon Aiyuk": 1.07, "Jaylin Lane": 0.95, "Keenan Allen": 1.07, "Darren Waller": 1.05, "Tyrone Tracy": 1.07, "Raheim Sanders": 1.07, "Josh Cuevas": 1.02, "Courtland Sutton": 1.03, "J.K. Dobbins": 1.07, "Samaje Perine": 1.09, "Darius Cooper": 0.94, "David Njoku": 1.05, "Reggie Virgil": 1.08, "Theo Johnson": 0.94, "Skyler Bell": 0.97, "Kaytron Allen": 0.97, "Dawson Knox": 0.9, "Efton Chism": 0.94, "Adam Randall": 1.07, "Tyquan Thornton": 0.97, "Marvin Mims": 0.96, "Trevor Etienne": 0.92, "Will Howard": 1.08, "Myles Price": 1.03, "MarShawn Lloyd": 1.02, "Kyle McCord": 1.07, "Jack Endries": 1.05, "Bryce Lance": 0.94, "Jalen Royals": 0.88, "Mason Rudolph": 1.14, "Jordan James": 0.96, "Jahan Dotson": 1.07, "DJ Giddens": 0.89, "Luke Musgrave": 0.92, "Jalen Nailor": 0.88, "Charlie Kolar": 0.88, "Brevyn Spann-Ford": 1.1, "Kendre Miller": 0.9, "Tai Felton": 1.04, "Elijah Higgins": 0.87, "Alvin Kamara": 0.95, "CJ Daniels": 0.95, "Justin Joly": 0.85, "LeQuint Allen": 0.96, "Trey Benson": 0.89, "Tyson Bagent": 0.96, "Noah Fant": 0.9, "Deion Burks": 0.89, "Xavier Restrepo": 1.11, "Mack Hollins": 1.07, "Will Kacmarek": 0.86, "Andrei Iosivas": 0.93, "Devin Singletary": 1.05, "Ty Johnson": 0.97, "Tutu Atwell": 0.93, "Isiah Pacheco": 1.11, "Deshaun Watson": 1.09, "Tommy DeVito": 1.15, "Xavier Legette": 0.81, "Kalif Raymond": 0.96, "Cooper Kupp": 1.08, "Tanner Koziol": 0.94, "Barion Brown": 0.96, "Tyler Huntley": 0.95, "Quinn Ewers": 1.1, "Marcus Mariota": 1.12, "Brenen Thompson": 0.89, "Colbie Young": 0.93, "Taylen Green": 0.94, "Jameis Winston": 1.19, "Eli Heidenreich": 0.94, "Garrett Nussmeier": 0.94, "Riley Leonard": 0.89, "Tanner McKee": 1.07, "Darnell Mooney": 0.81, "Jauan Jennings": 0.97, "Austin Ekeler": 1.04, "Jonnu Smith": 1.06, "Josh Williams": 1.07, "Tua Tagovailoa": 0.97, "Calvin Ridley": 1.07, "Davis Mills": 0.85, "Aaron Rodgers": 1.03, "Cole Payton": 0.85, "James Conner": 1.08, "Tyreek Hill": 1.04};
const TF_TRADE_DEV_PICKS = {"2027 Early 1st": 0.947, "2027 Mid 1st": 0.963, "2028 Mid 1st": 0.985, "2027 Late 1st": 1.007, "2029 Mid 1st": 0.981, "2027 Early 2nd": 0.963, "2027 Mid 2nd": 0.967, "2027 Late 2nd": 0.997, "2028 Mid 2nd": 0.993, "2029 Mid 2nd": 0.993, "2027 Early 3rd": 0.988, "2027 Mid 3rd": 0.994, "2027 Late 3rd": 1.005, "2028 Mid 3rd": 1.013, "2029 Mid 3rd": 1.013, "2027 Early 4th": 1.024, "2027 Mid 4th": 1.042, "2027 Late 4th": 1.072, "2028 Mid 4th": 1.077, "2029 Mid 4th": 1.118};
const tfKtcKey = (n) => String(n).toLowerCase().replace(/\b(jr|sr|ii|iii|iv)\b\.?/g, "").replace(/[^a-z0-9]/g, "");
function tfKtcLoad(key = TF_KTC.store) { try { const k = JSON.parse(localStorageGet(key) || "null"); return k && Array.isArray(k.rows) && k.rows.length ? k : null; } catch { return null; } }
function tfKtcWeight(k, now = Date.now()) {
  if (!k) return 0;
  const days = (now - new Date(k.date).getTime()) / 864e5;
  return days >= TF_KTC.days || !(days > -2) ? 0 : TF_KTC.weight * (1 - Math.max(0, days) / TF_KTC.days);
}
// Reads the text of KTC's dynasty rankings page as copied from a browser: a player name with
// his team stuck on the end, then "WR1•24.8 y.o.", a tier, the 30-day trend and the value.
// Picks read "2027 Early 1st", "PICK". Also takes plain "name, value" lines. The devy page
// reads name+school, "WR1", the draft year, a tier, the trend and the value: those rows come
// back with a year (devy: true).
function tfKtcParse(text) {
  const L = String(text || "").split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  const dv = L.map((x, i) => (/^(QB|RB|WR|TE)\d+$/.test(x) && /^20\d\d$/.test(L[i + 1] || "") && /^Tier/.test(L[i + 2] || "") ? i : -1)).filter((i) => i > 0);
  if (dv.length >= 20) {
    const out = [], seen = new Set();
    dv.forEach((i, n) => {
      const stop = n + 1 < dv.length ? dv[n + 1] - 2 : L.length, blk = [];
      for (let j = i + 3; j < Math.min(stop, i + 14); j++) { if (/^\d+$/.test(L[j])) blk.push(Number(L[j])); else if (blk.length) break; }
      const value = Math.max(...blk.slice(0, 2), 0);
      const name = L[i - 1].replace(/&amp;/g, "&").replace(/[A-Z&]{2,}$/, "").trim();
      if (!value || !name || seen.has(name)) return;
      seen.add(name); out.push({ name, pos: L[i].slice(0, 2), year: Number(L[i + 1]), value });
    });
    return Object.assign(out, { devy: true });
  }
  const head = (x) => /^(QB|RB|WR|TE)\d+\s*•\s*[\d.]+ y\.o\.$/.test(x) || x === "PICK";
  const at = L.map((x, i) => (head(x) && /^Tier/.test(L[i + 1] || "") ? i : -1)).filter((i) => i > 0);
  const rows = [], seen = new Set();
  at.forEach((i, n) => {
    const stop = n + 1 < at.length ? at[n + 1] - 2 : L.length;
    const blk = [];
    for (let j = i + 2; j < Math.min(stop, i + 14); j++) { if (/^\d+$/.test(L[j])) blk.push(Number(L[j])); else if (blk.length) break; }
    const value = Math.max(...blk.slice(0, 2), 0);
    const pos = L[i] === "PICK" ? "PICK" : L[i].slice(0, 2);
    const name = pos === "PICK" ? L[i - 1] : L[i - 1].replace(/(R?[A-Z]{2,3}|FA)$/, "");
    if (!value || seen.has(name)) return;
    seen.add(name); rows.push({ name, pos, value });
  });
  if (!rows.length) L.forEach((x) => { const m = x.match(/^(.+?)[,\t]\s*(\d{2,5})$/); if (m && !seen.has(m[1])) { seen.add(m[1]); rows.push({ name: m[1].trim(), pos: /^20\d\d /.test(m[1]) ? "PICK" : "", value: Number(m[2]) }); } });
  return rows;
}
// Price tiers by planned cost.
const TF_TIERS = [[100, "Elite"], [50, "Core"], [20, "Starter"], [5, "Depth"], [0, "Dart"]];
const tfTier = (p) => TF_TIERS.find(([min]) => p >= min)[1];
let tfData = null, tfLoading = null;
// The league on Sleeper, when the viewer has it: its members fill the team names (in
// roster order, so slot N is always the same team) and the viewer's own team is marked.
const tfLeague = { id: null, names: [], users: [], me: null, at: 0 };
// Market anchors for the whole price board (both can be changed in this browser in the war room):
// - pick28: what a 2028 1st sells for in auction money. Two real deals on 12-30 (DS107's and
//   HowieRoseman16's 2028 1sts to The_MeanMachine for $40 each). The 2027 picks are scaled so
//   an average 2028 1st, read off the 2027 1sts by KTC's 2028/2027 pick ratio (0.90 without a
//   KTC board), lands there.
// - topShare: the top player's price as a share of a $500 budget. Startup auctions run
//   top-heavy: Villains' $1,000 room paid 32% for Gibbs, 29% Bowers, 26% Bijan and Chase.
//   Player prices are reshaped by a power curve so the best one lands there, the rest taper,
//   and the room still totals $7,000.
// - tier: the players the room is talking about at that level. League chat 12-30: guesses for
//   Allen of $111, $125, $160 and $173, and ~$165 for Gibbs and JSN; Allen went for 25% in
//   Villains. The curve is fitted so the tier's average lands at topShare; each keeps his own
//   order within it (no flat price). topRange is the low-high read shown beside the top lots.
const TF_MARKET = { store: "tf-market", pick28: 32.5, topShare: 0.31, topRange: [0.26, 0.33], ratio28: 0.9, tier: ["Josh Allen", "Jaxon Smith-Njigba", "Jahmyr Gibbs"],
  // calls: [player, kept at least gap above these]. Derek 12-31 "bowers will go above them";
  // Gibbs is KTC's #1 and the chat has Gibbs and JSN together (~$165), so they stay level.
  calls: [["Brock Bowers", ["Josh Allen", "Bijan Robinson"], 3], ["Jahmyr Gibbs", ["Jaxon Smith-Njigba"], 0], ["Jaxon Smith-Njigba", ["Jahmyr Gibbs"], 0],
    ["Ja'Marr Chase", ["Bijan Robinson"], 0]], // KTC has Chase and Bijan level (8,969 vs 8,911)
  // reads: Derek's floors. 12-31 he said $139 was low for Bijan, so Bijan keeps $145.
  // 12-31 Derek: Bryant "at like 25" and never under half a 2028 1st (a Dynasty Daddy poll split 47/53 on Bryant vs a 2027 Mid 1st).
  reads: { "Bijan Robinson": 145, "Pat Bryant": 25 } };
function tfMarket() { let m = {}; try { m = JSON.parse(localStorageGet(TF_MARKET.store) || "{}") || {}; } catch {} return { pick28: m.pick28 ?? TF_MARKET.pick28, topShare: m.topShare ?? TF_MARKET.topShare }; }
// Auction money traded before or during the startup, agreed in the league (bylaws: auction $
// is tradable during the startup). Applied for everyone who opens the tab, on top of any
// moves logged in this browser. Teams are matched by Sleeper username once they've joined.
const TF_TRADES = [
  { date: "2026-12-30", from: "The_MeanMachine", to: "DS107", amount: 40, for: "DS107's 2028 1st" },
  { date: "2026-12-30", from: "The_MeanMachine", to: "HowieRoseman16", amount: 40, for: "HowieRoseman16's 2028 1st" },
];
const tfTradeTeam = (u) => tfLeague.users.indexOf(String(u).toLowerCase());
const tfOfficialMoves = () => TF_TRADES.map((t) => ({ ...t, fromI: tfTradeTeam(t.from), toI: tfTradeTeam(t.to) }));
const isTradingFloor = (entry) => /trading\s*floor/i.test(entry?.sleeper?.name || entry?.name || "");

// Called on every league switch: the auction board only shows for The Trading Floor.
function tfOnLeague(entry) {
  const btn = document.querySelector('.tabs button[data-tab="auction"]');
  if (!btn) return;
  const on = isTradingFloor(entry);
  btn.classList.toggle("hidden", !on);
  if (on) {
    const id = entry.sleeper?.league_id || null;
    if (id !== tfLeague.id) Object.assign(tfLeague, { id, names: [], me: null, at: 0 });
    btn.click();
  } else if (btn.classList.contains("active")) {
    document.querySelector('.tabs button[data-tab="rankings"]').click();
  }
}

async function tfSyncMembers() {
  if (!tfLeague.id || Date.now() - tfLeague.at < 60000) return;
  try {
    const [users, rosters] = await Promise.all([sleeperGet(`league/${tfLeague.id}/users`), sleeperGet(`league/${tfLeague.id}/rosters`)]);
    const byId = new Map((users || []).map((u) => [u.user_id, u]));
    const names = [], logins = [], me = state.user?.user_id;
    let mine = null;
    for (const r of rosters || []) {
      const i = r.roster_id - 1;
      if (i < 0 || i >= TF.teams) continue;
      const u = byId.get(r.owner_id);
      names[i] = u ? (u.metadata?.team_name || u.display_name || "").trim() : "";
      logins[i] = u ? String(u.display_name || u.username || "").toLowerCase() : "";
      if (me && (r.owner_id === me || (r.co_owners || []).includes(me))) mine = i;
    }
    Object.assign(tfLeague, { names, users: logins, me: mine, at: Date.now() });
  } catch (e) { console.error(`trading floor members: ${e.message || e}`); }
}
const tfView = { pos: "ALL", q: "", sold: false, sort: "plan", msg: "", pasteMsg: "",
  // Draft planner board filters.
  d: { pos: "ALL", q: "", max: "", age: "", only: "all", sort: "plan", limit: 80 } };

function tfLoad() {
  const blank = () => ({ names: [], mine: null, sales: [], moves: [], targets: [], avoid: [], strategy: "value", budget: null, kickers: [] });
  try { return Object.assign(blank(), JSON.parse(localStorageGet(TF.store) || "{}")); }
  catch { return blank(); }
}
function tfSave(s) { localStorageSet(TF.store, JSON.stringify(s)); }
const tfTeamName = (s, i) => (s.names[i] || "").trim() || `Team ${i + 1}`;
const tfPickLabel = (o) => `${Math.ceil(o / TF.teams)}.${String(((o - 1) % TF.teams) + 1).padStart(2, "0")}`;
const tfMoney = (n) => `$${Math.round(n).toLocaleString()}`;

// 2027 points per game. This league's first season is 2027, so every lineup here uses a
// 2027 projection, not this year's line. Per player, in this league's scoring:
// 1. Level: this season and last season by games played, weighted 1 and 0.4 (the
//    engine's backtested season weights; three seasons cut next-year error 3.05 -> 2.88).
// 2. Role: the engine's role multiplier (snap/target/carry share trend; swings mostly fade).
// 3. Age: one year along the position or archetype curve (growth before the peak,
//    decline after, steepest for RBs; rushing QBs on their own fitted curve).
// 4. Regression: a player keeps his position's backtested share of his points over
//    replacement next season. The backtest's share (QB 73%, WR 69%, RB 60%, TE 59%) counts
//    missed games, so it's divided by the backtest's games-played rate (QB 72%, RB 72%,
//    WR 77%, TE 76%) to get the per-game share (RB ~83%, WR ~89%, TE ~77%, QB ~97%);
//    missed games show as availability instead. A level built on more than one season is
//    surer, so the share rises with seasons of evidence (Spearman-Brown).
// 5. Year-2 jump: 2026 rookies take the next step of the rookie ramp (QB +19%, TE +29%,
//    WR +11%, RB +5%), and 2025 rookies the last step.
// 6. News: 20% from what the market (sites average) says, as the points of the players
//    at his position the market prices closest to him. The market moves on news this
//    model can't see (new team, coach, contract, injury recovery).
// Availability (games missed this year and next) is shown, not baked into per-game points.
// 2027 rookies: each pick is the class prospect at that slot by this league's values
// (1.01 = Jeremiah Smith), projected from our research tier as a rank at his position,
// with a first-year ramp.
const TF_AGE_CURVES = { QB: [25, 33, 0.06, 0.08], RB: [22, 26, 0.08, 0.1], WR: [23, 29, 0.08, 0.1], TE: [25, 30, 0.1, 0.1] };
const TF_YEAR2 = { QB: 1.19, RB: 1.05, WR: 1.11, TE: 1.29 }, TF_YEAR3 = { QB: 1.05, RB: 1, WR: 1.04, TE: 1.11 };
const TF_RAMP1 = { QB: 0.6, RB: 0.85, WR: 0.7, TE: 0.5 }, TF_RAMP1_ELITE = { QB: 0.8, RB: 0.95, WR: 0.9, TE: 0.7 };
const TF_TIER_RANK = [null, 0.5, 1, 1.75, 2.5, 3.5];
let tfDevy = null;
function tfOutlook(d) {
  const model = d.model || {}, curves = model.archetype_curves || {}, stab = model.stability || {};
  const repl = model.replacement_ppg || {}, sw = (model.backtest || {}).season_weights || { last: 1, two_ago: 0.4 };
  const curveAt = (pos, age, arch) => {
    const [a, b, g, dd] = curves[arch] || TF_AGE_CURVES[pos] || [24, 28, 0.05, 0.1];
    return age < a ? (1 - g) ** (a - age) : age > b ? Math.max(0, 1 - dd) ** (age - b) : 1;
  };
  const slots = (d.league && d.league.format && d.league.format.starting_slots) || [];
  const nT = (d.teams || []).length || 12, starter = {};
  ["QB", "RB", "WR", "TE"].forEach((pos) => {
    const need = Math.max(1, slots.filter((x) => x === pos).length) * nT;
    const top = d.players.filter((p) => p.pos === pos && p.ppg > 0).map((p) => p.ppg).sort((a, b) => b - a).slice(0, need);
    if (top.length) starter[pos] = top[top.length >> 1];
  });
  const levelOf = (p) => {
    // A 2nd-year player's last season was his rookie year, which says less about him now.
    const g = p.games || {}, parts = [[g.ppg, g.games, sw.last ?? 1], [g.ppg_last, g.games_last, (sw.two_ago ?? 0.4) * (p.exp === 1 ? 0.35 : 1)]]
      .filter(([v, n]) => v != null && n > 0).map(([v, n, w]) => [v, w * Math.min(17, n)]);
    // Recent form (last few games) counts like four extra games: where a player is now, going into 2027.
    if (g.recent != null && g.games >= 4) parts.push([g.recent, (sw.last ?? 1) * 4]);
    const wt = parts.reduce((t, x) => t + x[1], 0);
    return wt ? parts.reduce((t, x) => t + x[0] * x[1], 0) / wt : p.ppg || p.ros_ppg || 0;
  };
  // Market-implied points: median level of the 7 players at the position the market prices closest.
  const est = d.players.filter((p) => ["QB", "RB", "WR", "TE"].includes(p.pos) && ((p.games || {}).games >= 6 || (p.games || {}).games_last >= 6));
  const byPos = {};
  est.forEach((p) => (byPos[p.pos] = byPos[p.pos] || []).push({ m: p.sites_avg || p.value, v: levelOf(p) }));
  const marketPPG = (pos, m) => {
    const peers = (byPos[pos] || []).slice().sort((a, b) => Math.abs(a.m - m) - Math.abs(b.m - m)).slice(0, 7).map((x) => x.v).sort((a, b) => a - b);
    return peers.length ? peers[peers.length >> 1] : null;
  };
  const one = (p) => {
    const sit = p.situation || {}, why = [];
    const lvl = levelOf(p);
    let x = lvl;
    const g = p.games || {};
    why.push(`level ${lvl.toFixed(1)} (${g.games || 0} g 2026${g.games_last ? `, ${g.games_last} g 2025` : ""})`);
    if (sit.role && Math.abs(sit.role - 1) > 0.005) { x *= sit.role; why.push(`role ×${sit.role}`); }
    if (p.age) {
      const f = curveAt(p.pos, p.age + 1, sit.archetype) / (curveAt(p.pos, p.age, sit.archetype) || 1);
      if (Math.abs(f - 1) > 0.005) why.push(`age ${p.age}→${p.age + 1} ×${f.toFixed(2)}`);
      x *= f;
    }
    const av = ((model.backtest || {}).availability || {})[p.pos], r = repl[p.pos] || 0;
    const k1 = Math.min(0.97, (stab[p.pos] ?? 0.7) / ((av && av.mean) || 0.75));
    const nEff = Math.max(1, ((g.games || 0) * (sw.last ?? 1) + (g.games_last || 0) * (sw.two_ago ?? 0.4) * (p.exp === 1 ? 0.35 : 1)) / 17);
    const k = (nEff * k1) / (1 + (nEff - 1) * k1);
    if (x > r) { const y = r + k * (x - r); why.push(`regression ${(y - x).toFixed(1)}`); x = y; }
    if (p.exp === 0 && TF_YEAR2[p.pos]) { x *= TF_YEAR2[p.pos]; why.push(`year-2 jump ×${TF_YEAR2[p.pos]}`); }
    else if (p.exp === 1 && TF_YEAR3[p.pos] > 1) { x *= TF_YEAR3[p.pos]; why.push(`year-3 step ×${TF_YEAR3[p.pos]}`); }
    const mk = marketPPG(p.pos, p.sites_avg || p.value);
    if (mk != null) { const y = 0.8 * x + 0.2 * mk; if (Math.abs(y - x) >= 0.3) why.push(`market ${y > x ? "+" : ""}${(y - x).toFixed(1)}`); x = y; }
    if (sit.availability && sit.availability < 0.97) why.push(`availability ${Math.round(sit.availability * 100)}%`);
    if (p.injury) why.push(`now: ${p.injury}`);
    return { ppg: Math.max(0, x), why: why.join(" · "), avail: sit.availability || 1 };
  };
  // A 2027 rookie: our research tier as a rank at his position among 2027 projections.
  const posList = {};
  const rookie = (r) => {
    const pos = r.pos;
    if (!["QB", "RB", "WR", "TE"].includes(pos)) return null;
    if (!posList[pos]) posList[pos] = d.players.filter((p) => p.pos === pos && (p.games || {}).games > 0).map((p) => one(p).ppg).sort((a, b) => b - a);
    const res = tfDevy && tfDevy.get(String(r.name || "").toLowerCase().replace(/[^a-z]/g, ""));
    const n = TF.teams, list = posList[pos];
    let lvl, src;
    if (res && res.tier) {
      const kk = res.tier === 1 && res.rank <= 2 && pos !== "QB" ? 0.25 : TF_TIER_RANK[res.tier] || 3.5;
      lvl = list[Math.min(list.length - 1, Math.max(0, Math.round(kk * n) - 1))] || 0; src = `research tier ${res.tier}`;
    } else {
      lvl = marketPPG(pos, r.value) || 0; src = "value peers";
    }
    const ramp = (res && res.tier === 1 ? TF_RAMP1_ELITE : TF_RAMP1)[pos];
    return { lpos: pos, ppg: lvl * ramp, why: `2027 rookie ${r.name} (${pos}): ${src}, settles ~${lvl.toFixed(1)}, year-1 ramp ×${ramp}` };
  };
  return { one, rookie };
}

// Every asset on the board with its value and planned price.
// 14-team starters by 2027 points: QB 1 + SF (28), RB 2, WR 3, TE 1, then 3 flex from the
// best remaining RB/WR/TE. Replacement = the best player left out at each position.
// Ranked by weekly points: per-game points times the share of weeks he actually played
// the last two seasons, so a backup with a few good spot starts isn't mistaken for a
// starter. That's what makes the 29th QB (the first not starting here) a real drop-off.
function tfStarters(players, teams) {
  const by = {}, wk = (a) => a.ppg * (a.share ?? 1);
  ["QB", "RB", "WR", "TE"].forEach((p) => (by[p] = players.filter((a) => a.pos === p).sort((x, y) => wk(y) - wk(x))));
  const take = { QB: 2 * teams, RB: 2 * teams, WR: 3 * teams, TE: teams };
  const flex = [...by.RB.slice(take.RB), ...by.WR.slice(take.WR), ...by.TE.slice(take.TE)].sort((x, y) => wk(y) - wk(x)).slice(0, 3 * teams);
  flex.forEach((a) => (take[a.pos] += 1));
  const repl = {};
  Object.keys(by).forEach((p) => { const r = by[p][take[p]] || by[p][by[p].length - 1]; repl[p] = r ? wk(r) : 0; });
  return { repl, take };
}
function tfAssets(d, mirage) {
  const out = tfOutlook(d);
  // Retired players (data/injury_overrides.json next_season) aren't for sale.
  const players = d.players.filter((p) => ["QB", "RB", "WR", "TE"].includes(p.pos) && p.value > 0 && p.next_season !== "retired")
    .map((p) => ({ id: p.id, name: p.name, pos: p.pos, team: p.team || "", age: p.age, value: p.value, market: p.sites_avg || p.value, dp: (p.sources_raw || {}).dynastyprocess || 0, ra: (p.sources_raw || {}).rosteraudit || 0, prem: p.premium || 1, ...(({ ppg, why, avail }) => ({ ppg, why, avail }))(out.one(p)), ppg26: (p.games || {}).ppg ?? p.ppg ?? 0,
      share: Math.min(1, (((p.games || {}).games || 0) + 0.5 * ((p.games || {}).games_last || 0)) / (Math.max(1, (Number(d.week) || 14) - 1) + 8.5)), kind: "player" }));
  // 2027 picks: stretch the source league's linear slot curve over 56 slots.
  const rd = d.rookie_draft || {};
  const board = (rd.board || []).filter((b) => b.round <= 4).sort((a, b) => a.overall - b.overall);
  const sv = board.map((b) => b.slot_value || b.pick_value || 0);
  const locked = (rd.class || []).find((c) => c.lock_overall === 1);
  // The prospect each slot should land: the class by this league's value, 1.01 locked.
  const cls = (rd.class || []).filter((c) => c !== locked).sort((a, b) => b.value - a.value);
  if (locked) cls.unshift(locked);
  const slotValue = (o) => {
    if (!sv.length) return 0;
    const x = 1 + ((o - 1) * (sv.length - 1)) / (TF.picks - 1), i = Math.floor(x) - 1, f = x - Math.floor(x);
    return sv[i] * (1 - f) + sv[Math.min(i + 1, sv.length - 1)] * f;
  };
  const picks = Array.from({ length: TF.picks }, (_, k) => {
    const o = k + 1, label = tfPickLabel(o);
    const v = o === 1 && locked ? Math.max(locked.value, slotValue(1)) : slotValue(o);
    return { id: `tf:${label}`, name: `2027 ${label} pick`, pos: "PICK", team: "", age: null, value: Math.round(v), kind: "pick", round: Math.ceil(o / TF.teams), overall: o,
      note: cls[o - 1] ? (o === 1 && locked ? cls[0].name : `likely ${cls[o - 1].name}`) : "", ...((cls[o - 1] && out.rookie(cls[o - 1])) || {}) };
  });
  const all = players.concat(picks);
  const n = TF.teams * TF.regular + TF.picks;
  const pool = TF.teams * TF.budget - n;
  // Boneyard's price-by-rank curve stretched to n lots and rescaled to this league's money.
  const B = TF_BONEYARD, bc = Array.from({ length: n }, (_, i) => {
    const x = (i * (B.length - 1)) / (n - 1), j = Math.floor(x), f = x - j;
    return B[j] * (1 - f) + B[Math.min(j + 1, B.length - 1)] * f;
  });
  const bOver = bc.reduce((t, v) => t + v - 1, 0) || 1;
  const vc = TF_VILLAINS.curve.split(",").map(Number).slice(0, n);
  while (vc.length < n) vc.push(1);
  const vOver = vc.reduce((t, v) => t + v - 1, 0) || 1;
  // Both rooms' price-by-rank shapes, rescaled to this league's money.
  const rankCurve = bc.map((v, i) => (1 - TF_VILLAINS.curveWeight) * (1 + ((v - 1) * pool) / bOver) + TF_VILLAINS.curveWeight * (1 + ((vc[i] - 1) * pool) / vOver));
  // $1 each, plus a share of the rest by (score above the (n+1)th-best)^power, then blended
  // with the rank curve by where the asset ranks on that score.
  const price = (key, out) => {
    const s = all.slice().sort((a, b) => b[key] - a[key]);
    const repl = s[n] ? s[n][key] : 0;
    const w = s.map((a, i) => (i < n ? Math.max(0, a[key] - repl) ** TF_CURVE.power : 0));
    const tot = w.reduce((t, x) => t + x, 0) || 1;
    s.forEach((a, i) => { a[out] = i < n ? (1 - TF_CURVE.blend) * (1 + (pool * w[i]) / tot) + TF_CURVE.blend * rankCurve[i] : 1; });
    return repl;
  };
  // 14-team scarcity: how much more a starter is worth over replacement with 14 teams than
  // with 12 (the sites price 12-team superflex), per position, normalized; half goes to
  // what the room pays (Plan $), all of it to Fair $ through the 2027 production value.
  const pl = players.filter((a) => a.ppg > 0);
  const S14 = tfStarters(pl, TF.teams), S12 = tfStarters(pl, 12), scar = {};
  ["QB", "RB", "WR", "TE"].forEach((p) => {
    const top = pl.filter((a) => a.pos === p).sort((x, y) => y.ppg - x.ppg).slice(0, S12.take[p]);
    const v14 = top.reduce((t, a) => t + Math.max(0, a.ppg - S14.repl[p]), 0), v12 = top.reduce((t, a) => t + Math.max(0, a.ppg - S12.repl[p]), 0);
    scar[p] = v12 > 0 ? v14 / v12 : 1;
  });
  const mean = ["QB", "RB", "WR", "TE"].reduce((t, p) => t + scar[p], 0) / 4;
  Object.keys(scar).forEach((p) => (scar[p] /= mean));
  // 2027 production value: points over the 14-team replacement for a season, ranked and
  // mapped onto the engine's value scale so it can be blended with value.
  const vals = players.map((a) => a.value).sort((x, y) => y - x);
  const prod = players.map((a) => ({ a, v: Math.max(0, (a.ppg - (S14.repl[a.pos] || 0))) })).sort((x, y) => y.v - x.v);
  prod.forEach((x, i) => { x.a.prodValue = x.v > 0 ? vals[i] || 0 : 0; x.a.vor27 = x.v; });
  players.forEach((a) => { a.fairScore = (1 - TF_FAIR_2027) * a.value + TF_FAIR_2027 * a.prodValue; });
  picks.forEach((a) => { a.fairScore = a.value; });
  // Mirage ADP: a pick number there means "the Nth best asset" in that room; read it as the
  // market value of the Nth asset here today.
  const mk = all.map((a) => a.market || a.value).sort((x, y) => y - x);
  if (mirage) {
    all.forEach((a) => {
      const no = a.kind === "pick" ? mirage.picks[Math.round(((a.overall - 1) * (mirage.picks.length - 1)) / (TF.picks - 1))] : mirage.players.get(String(a.id));
      if (!no) return;
      a.adp = no; a.adpValue = mk[Math.min(mk.length - 1, no - 1)];
    });
  }
  const teMax = Math.max(1, ...all.filter((a) => a.pos === "TE").map((a) => a.market || a.value));
  all.forEach((a) => {
    const base = a.kind === "pick" ? a.value : a.market || a.value;
    // The position factor adjusts generic site values to TF's scoring (TE 1.75 etc.). Mirage's
    // draft spot already reflects the same scoring, so it isn't adjusted again.
    const pf = a.kind === "pick" ? 1 : (TF_CURVE.pos[a.pos] || 1) + (a.pos === "TE" ? TF_CURVE.teTop * Math.pow(base / teMax, 3) : 0);
    const blended = a.adpValue ? (1 - tfAdpWeight(a)) * base * pf + tfAdpWeight(a) * a.adpValue : base * pf;
    const m = a.kind === "pick" ? blended * (a.round > 1 ? TF_CURVE.latePicks : 1) : blended * Math.sqrt(scar[a.pos] || 1);
    a.score = m;
  });
  price("score", "base");
  // Villains comps: what each player or pick sold for there, moved to today's value and TF's money,
  // blended into Plan $ and rescaled so the room's total money is unchanged.
  const vf = pool / vOver, vnow = (paid, r) => 1 + (paid - 1) * vf * Math.pow(r, TF_VILLAINS.exp);
  // [paid, value change since Aug, TF/Villains scoring ratio]. One entry per player: where two
  // board names shared an initial and surname (B. Robinson, J. Taylor), the pricier one is kept.
  const vp = new Map(TF_VILLAINS.players.split(";").map((x) => { const [id, p, r, sc] = x.split(":"); return [id, [Number(p), r === "" ? 1 : Number(r), sc ? Number(sc) : 1]]; }));
  const vk = TF_VILLAINS.kickers.split(",").map(Number), vr = TF_VILLAINS.pickRatio.split(",").map(Number);
  all.forEach((a) => {
    const x = a.kind === "pick" ? [vk[a.overall - 1], vr[a.overall - 1]] : vp.get(String(a.id));
    if (!x || !x[0] || !(x[1] > 0)) return;
    const sc = x[2] || 1; // scoring: worth more or less here than in Villains' points
    a.vil = { paid: x[0], ratio: x[1], scoring: sc, then: 1 + (x[0] - 1) * vf * Math.pow(sc, TF_VILLAINS.exp), now: vnow(x[0], x[1] * sc) };
    const w = a.kind === "pick" ? TF_VILLAINS.pickWeight : TF_VILLAINS.playerWeight;
    a.base = (1 - w) * a.base + w * a.vil.now;
  });
  // KTC board (if pasted): its values are much flatter than auction money, so read them by
  // order. Matched players' values, best first, take matched players' prices, best first;
  // anything in between is interpolated. Picks: KTC's Early/Mid/Late of a round sets that
  // group's level (slots 1-4, 5-10, 11-14), keeping our spread inside the group.
  const ktc = tfKtcLoad(), kw = tfKtcWeight(ktc);
  const devy = tfKtcLoad(TF_KTC.devyStore), dw = tfKtcWeight(devy);
  // A value -> price reader: KTC's dynasty values when that board is in, else our own market
  // score. Matched players' values, best first, take matched players' prices, best first;
  // anything in between is interpolated.
  const byKey = kw > 0 ? new Map(ktc.rows.filter((r) => r.pos !== "PICK").map((r) => [tfKtcKey(r.name), r])) : null;
  const pairs = players.map((a) => [a, byKey ? (byKey.get(tfKtcKey(a.name)) || {}).value : a.score]).filter((x) => x[1] > 0);
  const ps = pairs.map((x) => x[0].base).sort((x, y) => y - x), vs = pairs.map((x) => x[1]).sort((x, y) => y - x);
  const toPrice = (v) => {
    if (!vs.length) return 1;
    if (v >= vs[0]) return ps[0];
    for (let i = 1; i < vs.length; i++) if (v >= vs[i]) return vs[i - 1] === vs[i] ? ps[i] : ps[i] + ((ps[i - 1] - ps[i]) * (v - vs[i])) / (vs[i - 1] - vs[i]);
    return ps[ps.length - 1] || 1;
  };
  if (kw > 0) {
    pairs.forEach(([a, v]) => { a.ktc = { value: v, price: toPrice(v), w: kw }; });
    // Picks: KTC's Early/Mid/Late of a round sets that group's level (slots 1-4, 5-10,
    // 11-14), keeping our spread inside the group.
    const grp = (a) => `${["1st", "2nd", "3rd", "4th"][a.round - 1]}:${(a.overall - 1) % TF.teams < 4 ? "Early" : (a.overall - 1) % TF.teams < 10 ? "Mid" : "Late"}`;
    const kp = new Map(ktc.rows.filter((r) => r.pos === "PICK").map((r) => { const m = r.name.match(/^2027 (Early|Mid|Late) (1st|2nd|3rd|4th)/); return m ? [`${m[2]}:${m[1]}`, r.value] : null; }).filter(Boolean));
    const gm = new Map();
    picks.forEach((a) => { const g = grp(a); gm.set(g, (gm.get(g) || []).concat(a)); });
    gm.forEach((xs, g) => {
      if (!kp.has(g)) return;
      const mean = xs.reduce((t, a) => t + a.base, 0) / xs.length, target = toPrice(kp.get(g));
      xs.forEach((a) => { a.ktc = { value: kp.get(g), price: 1 + (a.base - 1) * ((target - 1) / Math.max(0.01, mean - 1)), w: kw }; });
    });
  }
  // KTC devy board (if pasted): the 2027-eligible class, best first (Jeremiah Smith always
  // first), is the shape of the 2027 picks: pick N lands the Nth prospect. Devy values aren't
  // on the dynasty scale, so the top is pinned to Amon-Ra St. Brown (the user's read of
  // Smith: a WR4-5 overall) and the rest follow value^gamma. With KTC's dynasty board in,
  // gamma is fitted so the class's Early/Mid/Late averages match KTC's own 2027 pick values;
  // otherwise TF_KTC.devyGamma.
  let devyFit = null;
  if (dw > 0) {
    const ref = players.find((a) => tfKtcKey(a.name) === "amonrastbrown");
    const refV = ref && (pairs.find((x) => x[0] === ref) || [])[1];
    const cls = devy.rows.filter((r) => r.year === 2027).sort((x, y) => y.value - x.value);
    const js = cls.findIndex((r) => tfKtcKey(r.name) === "jeremiahsmith");
    if (js > 0) cls.unshift(cls.splice(js, 1)[0]);
    if (refV && cls.length >= 8) {
      const v1 = cls[0].value;
      let gamma = TF_KTC.devyGamma;
      const kp = kw > 0 ? new Map(ktc.rows.filter((r) => r.pos === "PICK").map((r) => [r.name.replace(/^2027 /, ""), r.value])) : new Map();
      const groups = [["Early 1st", 0, 4], ["Mid 1st", 4, 8], ["Late 1st", 8, 12], ["Early 2nd", 12, 16], ["Mid 2nd", 16, 20], ["Late 2nd", 20, 24]].filter((g) => kp.has(g[0]) && cls.length >= g[2]);
      if (groups.length >= 3) {
        let best = Infinity;
        for (let g = 0.2; g <= 1.5; g += 0.01) {
          const err = groups.reduce((t, [k, i, j]) => { const m = cls.slice(i, j).reduce((u, r) => u + refV * Math.pow(r.value / v1, g), 0) / (j - i); return t + Math.log(m / kp.get(k)) ** 2; }, 0);
          if (err < best) { best = err; gamma = g; }
        }
      }
      devyFit = { gamma, ref: ref.name, n: cls.length };
      picks.forEach((a) => {
        const r = cls[a.overall - 1];
        if (!r) return;
        a.devyV = refV * Math.pow(r.value / v1, gamma);
        a.ktc = { value: r.value, price: toPrice(a.devyV), w: dw, prospect: r.name, ppos: r.pos };
      });
    }
  }
  all.forEach((a) => { if (a.ktc) { a.ktc.before = a.base; a.base = (1 - a.ktc.w) * a.base + a.ktc.w * a.ktc.price; } });
  const over = all.reduce((t, a) => t + Math.max(0, a.base - 1), 0) || 1;
  all.forEach((a) => { a.base = 1 + (Math.max(0, a.base - 1) * pool) / over; });
  // Market anchors (TF_MARKET): 2027 picks scaled to the 2028 1st sales, then player prices
  // reshaped so the top one costs topShare of a budget; players fill the rest of the room.
  const mset = tfMarket(), market = { ...mset, m: 1, p: 1, ratio: TF_MARKET.ratio28, p28: null };
  all.forEach((a) => { a.pre = a.base; });
  const firsts = picks.filter((a) => a.round === 1);
  const kv = (re) => { const r = kw > 0 ? ktc.rows.filter((x) => x.pos === "PICK" && re.test(x.name)) : []; return r.length ? r.reduce((t, x) => t + x.value, 0) / r.length : 0; };
  const k27 = kv(/^2027 (Early|Mid|Late) 1st/), k28 = kv(/^2028 (Early|Mid|Late) 1st/);
  if (k27 && k28) market.ratio = k28 / k27;
  if (mset.pick28 > 1 && firsts.length) {
    const mean27 = firsts.reduce((t, a) => t + a.base, 0) / firsts.length, implied = 1 + (mean27 - 1) * market.ratio;
    market.m = Math.max(0.5, Math.min(3, (mset.pick28 - 1) / Math.max(0.01, implied - 1)));
    picks.forEach((a) => { a.base = 1 + (a.base - 1) * market.m; });
  }
  // 2028 picks at today's prices (not on the board; for auction-money trades).
  const g28 = (rd, grp) => {
    const xs = picks.filter((a) => a.round === rd && (grp === "Early" ? (a.overall - 1) % TF.teams < 4 : grp === "Mid" ? (a.overall - 1) % TF.teams >= 4 && (a.overall - 1) % TF.teams < 10 : (a.overall - 1) % TF.teams >= 10));
    const mean = xs.reduce((t, a) => t + a.base, 0) / (xs.length || 1), nm = `${grp} ${["1st", "2nd", "3rd", "4th"][rd - 1]}`;
    const r = kv(new RegExp(`^2028 ${nm}`)) && kv(new RegExp(`^2027 ${nm}`)) ? kv(new RegExp(`^2028 ${nm}`)) / kv(new RegExp(`^2027 ${nm}`)) : market.ratio;
    return { name: `2028 ${nm}`, price: 1 + (mean - 1) * r };
  };
  market.p28 = [1, 2].flatMap((rd) => ["Early", "Mid", "Late"].map((g) => g28(rd, g)));
  {
  const pl = all.filter((a) => a.kind === "player"), pickOver = picks.reduce((t, a) => t + Math.max(0, a.base - 1), 0);
  const room = Math.max(1, pool - pickOver), x = pl.map((a) => Math.max(0, a.base - 1)), top = Math.max(...x, 0);
  const shaped = (p) => { const sp = x.reduce((t, v) => t + Math.pow(v, p), 0) || 1; return (v) => (Math.pow(v, p) * room) / sp; };
  const tierI = TF_MARKET.tier.map((n) => pl.findIndex((a) => a.name === n)).filter((i) => i >= 0);
  const ref = tierI.length ? tierI.map((i) => x[i]) : [top];
  // Power that puts the tier's average at a given share of a budget.
  const fit = (share) => {
    const target = share * TF.budget - 1;
    if (!(target > 0) || !(top > 0)) return 1;
    let lo = 0.5, hi = 3;
    for (let k = 0; k < 50; k++) { const mid = (lo + hi) / 2, g = shaped(mid); if (ref.reduce((t, v) => t + g(v), 0) / ref.length < target) lo = mid; else hi = mid; }
    return (lo + hi) / 2;
  };
  market.p = mset.topShare > 0 ? fit(mset.topShare) : 1;
  const y = x.map(shaped(market.p));
  const [rl, rh] = TF_MARKET.topRange.map((r) => shaped(fit(r)));
  market.tier = tierI.map((i) => pl[i].name);
  pl.forEach((a, i) => { if (y[i] >= 40) a.range = [1 + Math.min(rl(x[i]), rh(x[i])), 1 + Math.max(rl(x[i]), rh(x[i]))]; });
  pl.forEach((a, i) => { a.base = 1 + y[i]; });
  }
  // Room model: see TF_ROOM.
  let kbase = null;
  const anchorRow = kw > 0 ? ktc.rows.find((r) => r.pos === "PICK" && r.name.startsWith(TF_ROOM.anchor)) : null;
  if (anchorRow) {
    // Rank-map a source's values onto DynastyProcess's scale, using players both have.
    const onTo = (to) => (get) => {
      const both = players.filter((a) => to(a) > 0 && get(a) > 0);
      const xs = both.map(get).sort((x, y) => y - x), ys = both.map(to).sort((x, y) => y - x);
      return (v) => {
        if (!xs.length || !(v > 0)) return 0;
        if (v >= xs[0]) return (ys[0] * v) / xs[0];
        for (let i = 1; i < xs.length; i++) if (v >= xs[i]) return ys[i] + ((ys[i - 1] - ys[i]) * (v - xs[i])) / Math.max(1e-9, xs[i - 1] - xs[i]);
        return (ys[ys.length - 1] * v) / xs[xs.length - 1];
      };
    };
    // Players are read onto DP's scale within their position (KTC and RosterAudit decide who's
    // better at a position; the room model, fitted on DP values, decides what positions cost, so
    // KTC's TE and QB levels aren't counted on top of it). Picks use the overall map.
    const kOf = (a) => (a.ktc && a.ktc.value > 0 && a.kind === "player" ? a.ktc.value : 0);
    const onDp = onTo((a) => a.dp || 0), onKtc = onTo(kOf);
    const fromKtc = onDp(kOf), fromRa = onDp((a) => a.ra || 0);
    const byPos = (get) => { const mp = {}; ["QB", "RB", "WR", "TE"].forEach((p) => { mp[p] = onDp((a) => (a.pos === p ? get(a) : 0)); }); return (a, v) => (mp[a.pos] ? mp[a.pos](v) : 0); };
    const ktcPos = byPos(kOf), raPos = byPos((a) => a.ra || 0);
    const scPos = {};
    players.forEach((a) => { const x = vp.get(String(a.id)); if (x && x[2]) (scPos[a.pos] = scPos[a.pos] || []).push(x[2]); });
    Object.keys(scPos).forEach((p) => { const xs = scPos[p].sort((x, y) => x - y); scPos[p] = xs[Math.floor(xs.length / 2)]; });
    const onKtcDp = onKtc((a) => a.dp || 0), onKtcRa = onKtc((a) => a.ra || 0);
    const W = TF_ROOM.weights, vs27 = new Map(ktc.rows.filter((r) => r.pos === "PICK").map((r) => [r.name.replace(/^2027 /, ""), r.value]));
    const grpName = (a) => `${(a.overall - 1) % TF.teams < 4 ? "Early" : (a.overall - 1) % TF.teams < 10 ? "Mid" : "Late"} ${["1st", "2nd", "3rd", "4th"][a.round - 1]}`;
    const ageM = (age) => { const x = Math.min(34, Math.max(21, age || 26)) - 25; return Math.exp(TF_ROOM.age[0] * x + TF_ROOM.age[1] * x * x); };
    const vOf = new Map(), posOf = new Map();
    all.forEach((a) => {
      if (a.kind === "pick") {
        a.kv0 = a.devyV || vs27.get(grpName(a)) || 0;
        a.vToday = fromKtc(a.kv0);
        vOf.set(a.id, a.vToday * TF_ROOM.m.PICK); posOf.set(a.id, "PICK");
        return;
      }
      const parts = [[W.ktc, ktcPos(a, kOf(a))], [W.dp, a.dp || 0], [W.ra, raPos(a, a.ra || 0)]].filter((x) => x[1] > 0);
      const wsum = parts.reduce((t, x) => t + x[0], 0);
      a.vToday = wsum ? Math.exp(parts.reduce((t, x) => t + x[0] * Math.log(x[1]), 0) / wsum) : 0;
      const KW = TF_ROOM.kvWeights || W, kp = [[KW.ktc, kOf(a)], [KW.dp, onKtcDp(a.dp || 0)], [KW.ra, onKtcRa(a.ra || 0)]].filter((x) => x[1] > 0), kws = kp.reduce((t, x) => t + x[0], 0);
      a.kv0 = kws ? Math.exp(kp.reduce((t, x) => t + x[0] * Math.log(x[1]), 0) / kws) : 0;
      const sc = (vp.get(String(a.id)) || [])[2] || scPos[a.pos] || 1;
      vOf.set(a.id, a.vToday * (TF_ROOM.m[a.pos] || 1) * ageM(a.age) * sc); posOf.set(a.id, a.pos);
    });
    // Villains dollars above $1 for an adjusted value, with that position's curve.
    const vil = (v, pos) => (Math.exp(TF_ROOM.c) * Math.pow(Math.max(0, v - TF_ROOM.f), TF_ROOM.k[pos] || 1)) / 1e3;
    const onBoard = new Set(picks.map((a) => a.id).concat(players.slice().sort((x, y) => y.kv0 - x.kv0).slice(0, Math.max(0, n - picks.length)).map((a) => a.id)));
    const board = all.filter((a) => onBoard.has(a.id)), room = TF.teams * TF.budget;
    const anchorP = mset.pick28 > 1 ? mset.pick28 : TF_ROOM.price, A0 = fromKtc(anchorRow.value) * TF_ROOM.m.PICK;
    // lam rescales value (DP's scale has moved since August); s converts Villains money to TF's.
    const sFor = (lam) => (room - board.length) / Math.max(1e-9, board.reduce((t, a) => t + vil(lam * vOf.get(a.id), posOf.get(a.id)), 0));
    const anchorAt = (lam) => 1 + sFor(lam) * vil(lam * A0, "PICK");
    let lo = Math.log(0.2), hi = Math.log(5), best = [Infinity, 1];
    for (let x = lo; x <= hi; x += 0.02) { const d = Math.abs(anchorAt(Math.exp(x)) - anchorP); if (d < best[0]) best = [d, Math.exp(x)]; }
    const lam = 1, sc0 = sFor(lam), gRoom = (a) => 1 + sc0 * vil(lam * vOf.get(a.id), posOf.get(a.id));
    // KTC order leads: one curve on the KTC-scale value, price = 1 + c*(v - F)^k, with F and c
    // solved so a 2028 Mid 1st is anchorP and the board adds to the room. The Villains room
    // model only nudges it (TF_ROOM.nudge of the log price), then the board is rescaled.
    // KTC order leads. Real December trades (public superflex leagues, a lone 2028 1st for one
    // asset) centered on a KTC ~4,540 player, so that player value is the $40 point, and a pick
    // is read as a player of (its KTC value x 4,540 / the 2028 Mid 1st's), which puts the 2028
    // Mid 1st at $40 too. Below it the price falls to $25 at KTC 3,800 and $1 at 2,900; above it
    // it rises to TF_ROOM.split.top at the best player, with the bend solved so the 336 lots add
    // to the room. The Villains room model then nudges each price (TF_ROOM.nudge of the log
    // price; not for the league chat's star tier, whose order stays KTC's).
    // Trade-led room curve (TF_ROOM.trade). Each player's value is his KTC value, times how he
    // has actually traded against KTC peers (TF_TRADE_DEV), times half his TF scoring premium.
    // Prices: the cheapest TR.low of the board goes for $1; from there a price rises to the anchor
    // (a 2028 Mid 1st) with bend TR.kb, then straight up from it, with the slope solved so the 336
    // lots add to $7,000. The shape (low share, kb, ka) was picked as the best fit to the Villains
    // sales moved to today. TR.pos is a quarter of how that room paid each position against this curve
    // (it paid QBs about 35% more and WRs and TEs about 30% less than KTC and TF scoring alone say).
    const pdev = (nm) => TF_TRADE_DEV_PICKS[nm] || 1;
    const TR = TF_ROOM.trade, Av = anchorRow.value * pdev(TF_ROOM.anchor), wN = 0, F0 = 0;
    // 2027 picks: each Early/Mid/Late group is scaled so its average is that group's KTC value
    // times how the group trades (TF_TRADE_DEV_PICKS); the devy board keeps the order inside it.
    const grp27 = {}; board.filter((a) => a.kind === "pick").forEach((a) => { (grp27[grpName(a)] ||= []).push(a); });
    // The group factors are spread smoothly between group centres, then the order is kept (1.01 >= 1.02 ...).
    const cen = Object.entries(grp27).map(([g, xs]) => { const kv = vs27.get(g); const gm = Math.exp(xs.reduce((t, a) => t + Math.log(Math.max(1, a.kv0)), 0) / xs.length);
      return { at: xs.reduce((t, a) => t + a.overall, 0) / xs.length, f: kv ? Math.log((kv * pdev(`2027 ${g}`)) / gm) : 0 }; }).sort((x, y) => x.at - y.at);
    const fAt = (o) => { if (!cen.length) return 0; if (o <= cen[0].at) return cen[0].f; for (let i = 1; i < cen.length; i++) if (o <= cen[i].at) { const u = (o - cen[i - 1].at) / (cen[i].at - cen[i - 1].at); return cen[i - 1].f + u * (cen[i].f - cen[i - 1].f); } return cen[cen.length - 1].f; };
    const pk27 = board.filter((a) => a.kind === "pick").sort((x, y) => x.overall - y.overall);
    pk27.forEach((a) => { a.kv0 *= Math.exp(fAt(a.overall)); });
    pk27.forEach((a, i) => { if (i && a.kv0 > pk27[i - 1].kv0) a.kv0 = pk27[i - 1].kv0; });
    const devK = new Map(Object.entries(TF_TRADE_DEV).map(([n, d]) => [tfKtcKey(n), d]));
    const newsK = new Map(Object.entries(TF_NEWS).map(([n, p]) => [tfKtcKey(n), 1 + p * (TR.news || 0)]));
    const tvOf = (a) => a.kind === "pick" ? a.kv0 : a.kv0 * (devK.get(tfKtcKey(a.name)) || 1) * Math.pow(a.prem || 1, 0.5) * ((TR.pos || {})[a.pos] || 1) * (newsK.get(tfKtcKey(a.name)) || 1);
    const tvs = board.map(tvOf).sort((x, y) => x - y), F = tvs[Math.floor(TR.low * tvs.length)];
    const lowP = (v) => 1 + (anchorP - 1) * Math.pow(Math.min(1, Math.max(0, (v - F) / (Av - F))), TR.kb);
    const lowSum = board.reduce((t, a) => t + (tvOf(a) < Av ? lowP(tvOf(a)) : anchorP), 0);
    const slope = Math.max(0, room - lowSum) / Math.max(1e-9, board.reduce((t, a) => t + Math.pow(Math.max(0, tvOf(a) - Av), TR.ka), 0));
    const priceTV = (v) => (v < Av ? lowP(v) : anchorP + slope * Math.pow(v - Av, TR.ka));
    const kk = TR.kb, top = priceTV(Math.max(...tvs)), sMid = 1, mixS = 1;
    const g = (a) => priceTV(tvOf(a));
    const pickAt = (kv) => priceTV(kv);
    const band = (p) => TF_ROOM.range.find((r) => p >= r[0]);
    all.forEach((a) => {
      a.preKtcBase = a.base; a.onBoard = onBoard.has(a.id); a.roomV = vOf.get(a.id);
      a.base = a.onBoard ? g(a) : 1; a.model = a.base;
      const b = a.kind === "player" && band(a.base); a.range = b ? [a.base * b[1], a.base * b[2]] : null;
    });
    // KTC guard (TF_ROOM.guard). The plain KTC price is the price the board pays at that player's
    // KTC rank among players. A player may sit off it only for a named reason: how he trades
    // (TF_TRADE_DEV), this league's scoring (half the TF premium) or how Villains paid his position;
    // those move him by (their product)^G.e, at most G.lo..G.hi (with 45,000 December trades no player comes near either end). News is not a reason (KTC and the
    // trades already carry it). Players are then scaled so their total is kept.
    const G = TF_ROOM.guard;
    if (G) {
      const pl = board.filter((a) => a.kind === "player" && kOf(a) > 0), pSum = pl.reduce((t, a) => t + a.base - 1, 0);
      const ps = pl.map((a) => a.base).sort((x, y) => y - x);
      pl.slice().sort((x, y) => kOf(y) - kOf(x)).forEach((a, i) => { a.ktcP = ps[i]; a.ktcRank = i + 1; });
      pl.forEach((a) => { const r = (devK.get(tfKtcKey(a.name)) || 1) * Math.pow(a.prem || 1, 0.5) * ((TR.pos || {})[a.pos] || 1);
        a.why = r; a.base = 1 + (a.ktcP - 1) * Math.min(G.hi, Math.max(G.lo, Math.pow(r, G.e))); });
      // Players KTC doesn't list can't be checked, so they go for at most $3.
      board.forEach((a) => { if (a.kind === "player" && !(kOf(a) > 0) && a.base > 3) a.base = 3; });
      const nSum = pl.reduce((t, a) => t + a.base - 1, 0) || 1; pl.forEach((a) => { a.base = 1 + ((a.base - 1) * pSum) / nSum; });
    }
    // Read the room on the stars (TF_MARKET): the league chat's tier is lifted until it averages
    // topShare, with the lift tapering to nothing by the 25th-priced player, and every other
    // player scaled so the players' total is kept; picks are untouched. Then the user's calls
    // (TF_MARKET.calls: Bowers goes above Allen and Bijan) are applied.
    const tierA = TF_MARKET.tier.map((nm) => players.find((a) => a.name === nm)).filter(Boolean);
    const plB = board.filter((a) => a.kind === "player").sort((x, y) => y.base - x.base), plRoom = plB.reduce((t, a) => t + (a.base - 1), 0);
    const rk = new Map(plB.map((a, i) => [a.id, i]));
    // Lift by rank (full at the top, none from the 25th player on), then scale every player so
    // the players' total is kept; the lift is solved so the tier lands at topShare.
    const lift = (t) => { const raw = new Map(plB.map((a) => [a.id, (a.base - 1) * (1 + (t - 1) * Math.max(0, 1 - rk.get(a.id) / 24))]));
      const sum = [...raw.values()].reduce((u, v) => u + v, 0) || 1; plB.forEach((a) => raw.set(a.id, 1 + (raw.get(a.id) * plRoom) / sum)); return raw; };
    const tierAvg = (mp) => tierA.reduce((u, a) => u + (mp.get(a.id) || a.base), 0) / (tierA.length || 1) / TF.budget;
    const modelShare = tierA.length ? tierAvg(new Map()) : 0;
    const share = mset.topShare > 0 ? mset.topShare : TF_MARKET.topShare;
    let lt = 1, ht = 3; for (let i = 0; i < 50; i++) { const m = (lt + ht) / 2; if (tierAvg(lift(m)) < share) lt = m; else ht = m; }
    const pw = tierA.length && modelShare < share && !TF_ROOM.split ? (lt + ht) / 2 : 1, newB = lift(pw); // the split curve sets the stars itself
    plB.forEach((a) => { a.base = newB.get(a.id); });
    Object.entries(TF_MARKET.reads || {}).forEach(([who, fl]) => { const a = plB.find((x) => x.name === who); if (a && a.base < fl) a.base = fl; }); // the user's floors
    (TF_MARKET.calls || []).forEach(([who, over, gap = 3]) => { const a = plB.find((x) => x.name === who), hi = Math.max(0, ...plB.filter((x) => over.includes(x.name)).map((x) => x.base)); if (a && a.base < hi + gap) a.base = hi + gap; });
    // Jeremiah Smith (the 1.01) is priced like Amon-Ra St. Brown (the user's rule).
    // and is never below the 1.02.
    const p101 = picks.find((a) => a.overall === 1), p102 = picks.find((a) => a.overall === 2), amon = plB.find((a) => tfKtcKey(a.name) === "amonrastbrown");
    const to101 = Math.max(amon ? amon.base : p101 ? p101.base : 0, p102 ? p102.base + 5 : 0);
    const pickOver = p101 ? to101 - p101.base : 0;
    if (p101) p101.base = to101;
    const over = plB.reduce((t, a) => t + a.base - 1, 0) - plRoom + pickOver, deep = plB.filter((a) => rk.get(a.id) >= 24 && (TF_MARKET.reads || {})[a.name] == null), deepSum = deep.reduce((t, a) => t + a.base - 1, 0);
    if (deepSum > over) deep.forEach((a) => { a.base = 1 + (a.base - 1) * (1 - over / deepSum); }); // the calls' net change comes off (or goes to) the deep end
    plB.forEach((a) => { const b = band(a.base); a.range = b ? [a.base * b[1], a.base * b[2]] : null; });
    const f = 0;
    kbase = { anchor: TF_ROOM.anchor, anchorValue: anchorRow.value, price: anchorP, anchorAt: pickAt(Av), roomAnchor: anchorAt(lam), floor: F, bend: kk, top, money: sc0, modelShare, power: pw, total: Math.round(board.reduce((t, a) => t + a.base, 0)), share };
    market.kbase = kbase;
    market.p28 = ["Early", "Mid", "Late"].flatMap((gname) => ["1st", "2nd"].map((rd) => { const r = ktc.rows.find((x) => x.pos === "PICK" && x.name.startsWith(`2028 ${gname} ${rd}`)); return r ? { name: `2028 ${gname} ${rd}`, price: pickAt(r.value * pdev(`2028 Mid ${rd}`)) } : null; })).filter(Boolean)
      .sort((x, y) => (x.name.includes("1st") ? 0 : 1) - (y.name.includes("1st") ? 0 : 1));
  }
  if (!anchorRow && TF_SAVED.players) {
    // No KTC paste: use the saved board (TF_SAVED). Players not on it go for $1.
    const sv = new Map(Object.entries(TF_SAVED.players).map(([nm, p]) => [tfKtcKey(nm), p]));
    const band = (p) => TF_ROOM.range.find((r) => p >= r[0]);
    all.forEach((a) => {
      const p = a.kind === "pick" ? TF_SAVED.picks[a.overall - 1] : sv.get(tfKtcKey(a.name));
      a.onBoard = p != null; a.base = p != null ? p : 1; a.model = a.base;
      const b = a.kind === "player" && band(a.base); a.range = b ? [a.base * b[1], a.base * b[2]] : null;
    });
    market.saved = TF_SAVED.date;
  }
  const repl = price("fairScore", "fair");
  all.sort((a, b) => b.base - a.base || (b.onBoard ? 1 : 0) - (a.onBoard ? 1 : 0) || b.value - a.value);
  all.forEach((a, i) => { a.rank = i + 1; a.edge = a.fair - a.base; a.tier = tfTier(a.base); });
  return { all, byId: new Map(all.map((a) => [a.id, a])), repl, n, scar, repl27: S14.repl, take27: S14.take, market, ktc: kw > 0 ? { date: ktc.date, weight: kw, rows: ktc.rows.length } : null, ktcStale: !!ktc && kw === 0,
    devy: devyFit && dw > 0 ? { date: devy.date, weight: dw, ...devyFit } : null, devyStale: !!devy && dw === 0 };
}

// Each team's money, spots and picks from the log.
function tfTeams(s, A) {
  const teams = Array.from({ length: TF.teams }, (_, i) => ({ i, name: tfTeamName(s, i), spent: 0, extra: 0, players: [], picks: [] }));
  s.sales.forEach((x) => {
    const t = teams[x.team], a = A.byId.get(x.id);
    if (!t || !a) return;
    t.spent += x.price;
    (a.kind === "pick" ? t.picks : t.players).push({ ...a, price: x.price });
  });
  const moved = (from, to, amount) => { if (teams[from]) teams[from].extra -= amount; if (teams[to]) teams[to].extra += amount; };
  tfOfficialMoves().forEach((m) => { if (m.fromI >= 0 && m.toI >= 0) moved(m.fromI, m.toI, m.amount); });
  s.moves.forEach((m) => moved(m.from, m.to, m.amount));
  teams.forEach((t) => {
    t.left = TF.budget + t.extra - t.spent;
    const kickerUsed = Math.min(TF.kickerSpots, t.picks.length);
    t.regularUsed = t.players.length + (t.picks.length - kickerUsed);
    t.open = Math.max(0, TF.regular - t.regularUsed) + (TF.kickerSpots - kickerUsed);
    t.maxBid = t.open ? t.left - (t.open - 1) : 0;
    t.firsts = t.picks.filter((p) => p.round === 1).length;
  });
  return teams;
}

// Live prices: the room teaches the board. Each sale of $3+ is a ratio of price to plan. An unsold
// lot learns from sales of players planned near its price (a Gaussian kernel on log plan $, width
// 0.8; other positions count 30%), shrunk toward "on plan" with 3 sales' worth of prior, and each
// ratio held to 0.5x-2x so one wild bid can't swing the board. Then half of the gap between the
// money teams have left and what the board still asks is passed on. Replaying the Villains
// startup in 10 random nomination orders, this predicted the next sale with a median miss of 28.2%
// (mean 36.6%), against 30.1% (37.7%) for the board alone and 28.9% (37.9%) for the old
// position-and-tier pools. A lot never prices above what the second-richest team can still bid.
// The pools by position and tier are still kept for the room read.
const TF_LIVE = { bw: 0.8, k: 3, xpos: 0.3, clamp: 0.7, infl: 0.5 };
function tfLive(s, A, teams) {
  const sold = new Set(s.sales.map((x) => x.id));
  const left = A.all.filter((a) => !sold.has(a.id));
  const slots = Math.max(0, A.n - s.sales.length);
  const cash = teams.reduce((t, x) => t + Math.max(0, x.left), 0);
  const pool = {}, obs = [];
  s.sales.forEach((x) => {
    const a = A.byId.get(x.id); if (!a || a.base < 3) return; // $1-$2 lots say little about the room
    const r = Math.max(-TF_LIVE.clamp, Math.min(TF_LIVE.clamp, Math.log(Math.max(0.2, x.price / a.base))));
    obs.push({ lb: Math.log(a.base), pos: a.pos, r });
    [`pos:${a.pos}`, `tier:${a.tier}`, "all"].forEach((k) => { const b = (pool[k] ||= { n: 0, sum: 0, paid: 0, plan: 0 }); b.n += 1; b.sum += r; b.paid += x.price; b.plan += a.base; });
  });
  const habit = (k) => { const b = pool[k]; return b ? Math.exp((b.sum / b.n) * (b.n / (b.n + 6))) : 1; };
  const adj = (a) => {
    if (!obs.length) return 1;
    const lb = Math.log(Math.max(1, a.base)); let w = 0, wr = 0;
    obs.forEach((o) => { const d = (o.lb - lb) / TF_LIVE.bw, ww = Math.exp(-0.5 * d * d) * (o.pos === a.pos ? 1 : TF_LIVE.xpos); w += ww; wr += ww * o.r; });
    return Math.exp(wr / (w + TF_LIVE.k));
  };
  const top = left.slice(0, slots);
  const adjOf = new Map(top.map((a) => [a.id, adj(a)]));
  const planned = top.reduce((t, a) => t + (a.base - 1) * adjOf.get(a.id), 0);
  const spare = cash - slots;
  const factor = s.sales.length && planned > 0 ? Math.pow(Math.max(0, spare) / planned, TF_LIVE.infl) : 1;
  const bids = teams.map((t) => Math.max(0, t.maxBid || 0)).sort((x, y) => y - x), cap = s.sales.length ? (bids[1] || bids[0] || Infinity) + 1 : Infinity;
  const live = new Map(left.map((a, i) => [a.id, i < slots ? Math.min(cap, 1 + (a.base - 1) * adjOf.get(a.id) * factor) : 1]));
  const raw = factor * (planned / Math.max(1, top.reduce((t, a) => t + (a.base - 1), 0)));
  return { live, factor: s.sales.length ? raw : 1, cash, slots, sold, pool, habit, cap };
}

function tfMatch(A, text) {
  const q = String(text || "").toLowerCase().replace(/[^a-z0-9.]/g, "");
  if (!q) return null;
  const key = (a) => a.name.toLowerCase().replace(/[^a-z0-9.]/g, "");
  const pick = q.match(/^(?:2027)?([1-4])\.(\d{1,2})(?:pick)?$/);
  if (pick) return A.byId.get(`tf:${pick[1]}.${pick[2].padStart(2, "0")}`) || null;
  const ks = (tfLoad().kickers || []), ki = ks.findIndex((n) => n && key({ name: n }) === q); // a tracker kicker's name = his pick
  if (ki >= 0) return A.all.find((a) => a.kind === "pick" && a.overall === ki + 1) || null;
  return A.all.find((a) => key(a) === q) || A.all.find((a) => key(a).startsWith(q)) || A.all.find((a) => key(a).includes(q)) || null;
}

// ---------- Pick kicker tracker ----------
// Bylaws (auction guide, "Pick tracker"): the commish posts the 56 kickers before the auction, one per
// pick 1.01-4.14, and the tracker is the official record of who owns each 2027 pick. The log lives in
// one browser, so the league sees it through a share link: tf-tracker.html with the tracker packed in
// the link itself (no server, nothing saved anywhere). Each update means a new link.
function tfTrackerData(s, A) {
  const by = new Map(s.sales.map((x) => [x.id, x]));
  return A.all.filter((a) => a.kind === "pick").sort((x, y) => x.overall - y.overall).map((a) => {
    const x = by.get(a.id); return { pick: a.name.replace(/^2027 | pick$/g, ""), kicker: (s.kickers || [])[a.overall - 1] || "", owner: x ? tfTeamName(s, x.team) : "", price: x ? x.price : null, plan: a.base };
  });
}
function tfTrackerLink(s, A) {
  const rows = tfTrackerData(s, A).map((r) => [r.pick, r.kicker, r.owner, r.price]);
  const json = JSON.stringify({ u: new Date().toISOString().slice(0, 10), r: rows });
  const b64 = btoa(unescape(encodeURIComponent(json))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return new URL(`tf-tracker.html#d=${b64}`, location.href).href;
}
function tfTrackerSection(s, A) {
  const rows = tfTrackerData(s, A), named = rows.filter((r) => r.kicker).length, sold = rows.filter((r) => r.owner).length;
  return `<details${named ? "" : ""}><summary>Pick kicker tracker <span class="muted small">(${named} of ${TF.picks} kickers named, ${sold} picks sold)</span></summary>
    <p class="muted small">Paste the 56 kickers in pick order, one per line (1.01 first). Then a kicker's name works in Log a sale, and the share link gives the league a read-only tracker: pick, kicker, owner and price. Send a fresh link after each kicker sale.</p>
    <textarea id="tf-kick" rows="4" style="width:100%" placeholder="Kicker for 1.01&#10;Kicker for 1.02&#10;...">${esc((s.kickers || []).join("\n"))}</textarea>
    <div class="toolbar"><button id="tf-kick-save" class="chip">Save kickers</button><button id="tf-kick-link" class="chip active">Copy share link</button><button id="tf-kick-bylaws" class="chip">Copy for the bylaws site</button><span id="tf-kick-msg" class="muted"></span></div>
    <div class="table-wrap"><table><thead><tr><th>Pick</th><th>Kicker</th><th>Owner</th><th class="num">Price</th><th class="num">Plan $</th></tr></thead><tbody>
      ${rows.map((r) => `<tr><td>${esc(r.pick)}</td><td>${esc(r.kicker) || '<span class="muted">-</span>'}</td><td>${esc(r.owner) || '<span class="muted">unsold</span>'}</td><td class="num">${r.price != null ? tfMoney(r.price) : ""}</td><td class="num muted">${tfMoney(r.plan)}</td></tr>`).join("")}
    </tbody></table></div></details>`;
}
function tfTrackerBind(s, A, redraw) {
  const msg = (t) => { const m = $("#tf-kick-msg"); if (m) m.textContent = t; };
  const copy = async (t, ok) => { try { await navigator.clipboard.writeText(t); msg(ok); } catch { const b = $("#tf-kick"); b.value = t; b.select(); msg("Copy didn't work here, so it's in the box: copy it from there."); } };
  if ($("#tf-kick-save")) $("#tf-kick-save").onclick = () => { const x = tfLoad(); x.kickers = $("#tf-kick").value.split("\n").map((l) => l.trim()).slice(0, TF.picks); tfSave(x); redraw(); };
  if ($("#tf-kick-link")) $("#tf-kick-link").onclick = () => copy(tfTrackerLink(tfLoad(), A), "Link copied. Post it in the league chat.");
  if ($("#tf-kick-bylaws")) $("#tf-kick-bylaws").onclick = () => copy(`const PICKS=${JSON.stringify(tfTrackerData(tfLoad(), A).filter((r) => r.kicker || r.owner).map((r) => [r.pick, r.kicker, r.owner, r.price]))};`, "Copied the PICKS line for the bylaws site's auction guide.");
}


// How the room is bidding: position and tier habits, and each team's style.
function tfRoomRead(s, A, teams, L) {
  const pct = (h) => { const v = Math.round((h - 1) * 100); return v === 0 ? "on plan" : `${v > 0 ? "+" : ""}${v}%`; };
  const cls = (h) => (h > 1.04 ? "down" : h < 0.96 ? "up" : "muted");
  const sc = ["QB", "RB", "WR", "TE"].map((p) => `${p} ×${A.scar[p].toFixed(2)}`).join(" · ");
  const scarLine = `<p class="muted">14-team scarcity (starter points over replacement here vs a 12-team league, half of it in Plan $): ${sc}. In 2027 the ${A.take27.QB + 1}th QB, the first one not starting, projects ${A.repl27.QB.toFixed(1)} a game, so every starting QB here is worth more than the 12-team sites say.</p>`;
  if (!s.sales.length) return `<h3>Room read</h3>${scarLine}<p class="muted">Once sales are logged this shows how the room is bidding by position, tier and team, and the live prices follow it.</p>`;
  const chip = (k, label) => { const b = L.pool[k]; if (!b) return ""; const h = L.habit(k); return `<div><label>${label} (${b.n})</label><b class="${cls(h)}">${pct(h)}</b></div>`; };
  const pos = ["QB", "RB", "WR", "TE", "PICK"].map((p) => chip(`pos:${p}`, p)).join("");
  const tiers = TF_TIERS.map(([, t]) => chip(`tier:${t}`, t)).join("");
  const style = teams.map((t) => {
    const won = t.players.concat(t.picks), plan = won.reduce((x, a) => x + a.base, 0), paid = won.reduce((x, a) => x + a.price, 0);
    const qbs = t.players.filter((a) => a.pos === "QB").length, young = won.filter((a) => a.kind === "pick" || (a.age || 99) <= 25).length;
    const tag = !won.length ? "hasn't bought" : paid > plan * 1.12 ? "aggressive" : paid < plan * 0.9 ? "bargain hunter" : "on plan";
    const lean = !won.length ? "" : young / won.length >= 0.6 ? "youth" : young / won.length <= 0.3 ? "win now" : "mixed";
    return `<li><span><b>${esc(t.name)}</b> <span class="muted">${tag}${lean ? ` · ${lean}` : ""}${won.length ? ` · ${qbs} QB` : ""}</span></span><span>${won.length ? `${tfMoney(paid)} on ${tfMoney(plan)} plan · ` : ""}${tfMoney(t.left)} left · max ${tfMoney(Math.max(0, t.maxBid))}</span></li>`;
  }).join("");
  const qbNeed = teams.filter((t) => t.players.filter((a) => a.pos === "QB").length < 2).length;
  const qbLeft = A.all.filter((a) => a.pos === "QB" && !L.sold.has(a.id) && a.base >= 10).length;
  return `<h3>Room read</h3>
    <p class="muted">${s.sales.length} sales logged. Percentages are price against plan, after shrinking small samples. The live prices below already follow them.</p>
    <div class="stats">${pos}</div><div class="stats" style="margin-top:8px">${tiers}</div>
    <p class="${qbNeed > qbLeft ? "down" : "muted"}">${qbNeed} teams still need a 2nd starting QB and ${qbLeft} QBs worth $10+ are left.${qbNeed > qbLeft ? " QB prices should climb from here." : ""}</p>
    ${scarLine}
    <details><summary>Each team's style</summary><ul class="card">${style}</ul></details>`;
}

// ---------- War room: strategy, budget split, tiers, pivots, nominations ----------
// Research behind the rules of thumb (Dec 2026): Dynasty League Football "Salary Cap
// Confidential: Startup Auction Strategies"; Legendary Upside "A Legendary Dynasty Auction";
// FanGraphs "Thinking About Auctions, Fast and Slow"; Fantasy Footballers "SuperFlex Auction
// Draft Roster Construction"; Fantasy Life "Budgeting Your Draft by Position".
const TF_WAR_POS = ["QB", "RB", "WR", "TE", "PICK"];
const TF_WAR_RULES = [
  ["Set a max for every target, then let him go", "Price each target from value before the auction and walk away once a bid passes it. Chasing past your number is how a plan breaks. Every winning bid gets logged, and the leftover money rolls to your next slot."],
  ["Don't price-enforce", "Only bid what you'd be happy to win at. Pushing a rival's price up with money you can't spare is the most common way to end up with a $60 player you never wanted."],
  ["Patience beats the opening rush", "Elite players usually go for 15-20% of a budget each, and aggressive rooms push the first WRs to about 25%. After the first 12-18 lots the early spenders run low, and the 2nd and 3rd tiers go cheap. Your plan's star (one hero) can go early. Most of the build should come after the rush."],
  ["Slow auctions reward the first proxy bid", "With a 24h clock you can set a max and walk away, which favors whoever bids first. While you're leading a lot that's about to close, hold off bidding on new ones: every bid you place frees money for the manager you just outbid."],
  ["Use the 3 on the block to read the market", "Put up a player like your target (same position and tier) while yours is live. It shows what the room will pay before your guy closes, and whoever wins him spends money that can't go to yours."],
  ["Nominate what you don't want first", "Early on, nominate players the room overrates (Plan $ above Fair $) to pull money off the table. Once the top tiers are gone and money is tight, switch to nominating your own mid-priced targets."],
  ["Spend on starters and hold 3 QBs", "Put 85-90% of your money into the 11 starters and buy the bench at $1-5. In superflex, 28 of the 32 NFL starting QBs get rostered as starters here, so a 3rd QB covers byes and injuries."],
  ["Watch positional runs", "When everyone chases QBs and WRs, RB prices lag, and the reverse happens too. The Room read below tracks this live. Buy the position the room is ignoring."],
  ["Keep $1 for every open spot", "Your real max bid is your money minus $1 for each other open spot. Spend it all: money left at the end is wasted."],
];

// "Name, max, tier" lines -> targets. Returns { got, miss }.
function tfParsePlan(A, text) {
  const got = [], miss = [];
  String(text || "").split(/\n+/).map((l) => l.trim()).filter(Boolean).forEach((line) => {
    const parts = line.split(/[,\t]|\s+-\s+|\s+\$/).map((x) => x.trim()).filter(Boolean);
    let name = parts.shift() || "", max = null, tier = "want";
    // "Ja'Marr Chase 120" with no comma: take the trailing number off the name.
    const tail = name.match(/^(.*?)\s+\$?(\d{1,3})$/);
    if (tail && !/^[1-4]\.\d+$/.test(name)) { name = tail[1]; max = Number(tail[2]); }
    parts.forEach((p) => {
      const t = p.toLowerCase().replace(/[^a-z$0-9]/g, "");
      if (/^\$?\d{1,3}$/.test(t)) max = Number(t.replace("$", ""));
      else if (/^must/.test(t)) tier = "must";
      else if (/^(backup|bench|bn|fallback)/.test(t)) tier = "backup";
      else if (/^want/.test(t)) tier = "want";
    });
    const a = tfMatch(A, name);
    if (a) got.push({ id: a.id, max: max || null, tier }); else miss.push(name);
  });
  return { got, miss };
}

function tfWarRoom(s, A, teams, L) {
  const me = s.mine != null ? teams[s.mine] : null;
  const live = (a) => Math.max(1, Math.round(L.live.get(a.id) ?? a.base));
  const pct = (x, t) => (t > 0 ? Math.round((100 * x) / t) : 0);
  const won = me ? me.players.concat(me.picks).map((a) => ({ ...a, paid: a.price, won: true })) : [];
  const tg = (s.targets || []).map((t) => ({ t, a: A.byId.get(t.id) })).filter((x) => x.a && !L.sold.has(x.a.id));
  const counted = tg.filter((x) => (x.t.tier || "want") !== "backup");
  const mine = won.concat(counted.map((x) => ({ ...x.a, paid: x.t.max || live(x.a), target: true, tier: x.t.tier || "want" })));
  const targeted = new Set(tg.map((x) => x.a.id)), avoid = new Set(s.avoid || []);
  const saleOf = new Map(s.sales.map((x) => [x.id, x.price]));

  // 1. Budget split: what the room is set to spend by position vs your plan.
  const lots = A.all.filter((a) => a.rank <= A.n);
  const roomBy = {}, meBy = {};
  lots.forEach((a) => (roomBy[a.pos] = (roomBy[a.pos] || 0) + (saleOf.get(a.id) ?? live(a))));
  mine.forEach((a) => (meBy[a.pos] = (meBy[a.pos] || 0) + a.paid));
  const roomTot = TF_WAR_POS.reduce((t, p) => t + (roomBy[p] || 0), 0);
  const meTot = TF_WAR_POS.reduce((t, p) => t + (meBy[p] || 0), 0);
  const splitRows = TF_WAR_POS.map((p) => {
    const r = pct(roomBy[p] || 0, roomTot), m = pct(meBy[p] || 0, TF.budget), d = m - r;
    const flag = !meTot ? "" : d >= 10 ? `<span class="down small">heavy</span>` : d <= -10 ? `<span class="muted small">light</span>` : `<span class="up small">in line</span>`;
    return `<li><span><span class="pos pos-${p}">${p === "PICK" ? "Picks" : p}</span> ${flag}</span>
      <span style="flex:0 0 55%;display:flex;gap:6px;align-items:center"><span style="flex:1;height:8px;border-radius:4px;background:var(--hi);position:relative;overflow:hidden">
        <span style="position:absolute;left:0;top:0;bottom:0;width:${Math.min(100, r)}%;background:var(--muted);opacity:.45"></span>
        <span style="position:absolute;left:0;top:2px;bottom:2px;width:${Math.min(100, m)}%;background:var(--green)"></span></span>
        <span class="small" style="width:92px;text-align:right">${meTot ? `${m}%` : "–"} <span class="muted">/ ${r}%</span></span></span></li>`;
  }).join("");
  const lu = tfBestLineup(mine);
  const starterIds = new Set(lu.slots.filter((x) => x.a).map((x) => x.a.id));
  const onStarters = mine.filter((a) => starterIds.has(a.id)).reduce((t, a) => t + a.paid, 0);
  const stars = mine.filter((a) => a.kind === "player" && a.paid >= 100);
  const qbs = mine.filter((a) => a.pos === "QB").length;
  const checks = meTot ? [
    [onStarters >= meTot * 0.8, `${pct(onStarters, meTot)}% of your planned money is on starters (aim for 85-90%).`],
    [stars.length <= 2, stars.length ? `${stars.length} star${stars.length > 1 ? "s" : ""} at $100+ (${stars.map((a) => esc(a.name)).join(", ")}). One hero plus mid-priced value fits a deep 14-team roster best.` : "No $100+ star yet. That's fine for a value build, but you'll need to win several $40-80 players."],
    [qbs >= 3, `${qbs} QB${qbs === 1 ? "" : "s"} planned. Superflex wants 3 (two starters plus bye cover).`],
    [lu.slots.every((x) => x.a), `${lu.slots.filter((x) => x.a).length} of 11 starting slots planned.`],
  ].map(([ok, t]) => `<li><span>${ok ? `<span class="up">✓</span>` : `<span class="down">!</span>`} ${t}</span></li>`).join("") : "";

  // 2. Tiers by position: what's left, the live price range, your targets in each, cliffs.
  const tierNames = TF_TIERS.map(([, t]) => t).filter((t) => t !== "Dart");
  const tierRows = ["QB", "RB", "WR", "TE", "PICK"].map((p) => {
    const cells = tierNames.map((t) => {
      const all = lots.filter((a) => a.pos === p && a.tier === t);
      if (!all.length) return "";
      const left = all.filter((a) => !L.sold.has(a.id)), prices = left.map(live);
      const mineIn = all.filter((a) => targeted.has(a.id) || won.some((w) => w.id === a.id));
      const cliff = left.length && left.length <= 2 && all.length > 2;
      return `<li><span><b>${t}</b> <span class="${cliff ? "down" : "muted"}">${left.length} of ${all.length} left${cliff ? " · tier cliff" : ""}</span>${mineIn.length ? `<br><span class="small">★ ${mineIn.map((a) => esc(a.name)).join(", ")}</span>` : ""}</span>
        <span class="small">${prices.length ? `${tfMoney(Math.min(...prices))}-${tfMoney(Math.max(...prices))}` : "gone"}</span></li>`;
    }).join("");
    return `<div class="card"><h4 style="margin:0 0 4px"><span class="pos pos-${p}">${p === "PICK" ? "Picks" : p}</span></h4><ul>${cells}</ul></div>`;
  }).join("");

  // 3. Pivot map: if a target goes past your max, the next players like him.
  const pivots = counted.slice().sort((x, y) => (y.t.max || live(y.a)) - (x.t.max || live(x.a))).slice(0, 12).map(({ t, a }) => {
    const mx = t.max || live(a);
    const alts = A.all.filter((b) => b.pos === a.pos && b.id !== a.id && !L.sold.has(b.id) && !avoid.has(b.id) && !targeted.has(b.id) && (b.avail ?? 1) >= 0.85
      && live(b) <= mx * 1.05 && live(b) >= Math.max(1, mx * 0.4))
      .sort((x, y) => (y.kind === "pick" ? y.fair - live(y) : (y.ppg || 0) * 6 + y.edge) - (x.kind === "pick" ? x.fair - live(x) : (x.ppg || 0) * 6 + x.edge)).slice(0, 3);
    const backups = tg.filter((x) => x.t.tier === "backup" && x.a.pos === a.pos && live(x.a) <= mx * 1.5).map((x) => x.a);
    const list = backups.concat(alts.filter((b) => !backups.some((k) => k.id === b.id))).slice(0, 3);
    return `<li style="flex-wrap:wrap;gap:2px 8px"><span style="white-space:nowrap"><span class="pos pos-${a.pos}">${a.pos === "PICK" ? "K" : a.pos}</span> <b>${esc(a.name)}</b> <span class="muted">past ${tfMoney(mx)} →</span></span>
      <span class="small">${list.map((b) => `${esc(b.name)} <span class="muted">~${tfMoney(live(b))}${b.ppg ? ` · ${b.ppg.toFixed(1)}` : ""}</span>`).join(" · ") || `<span class="muted">nothing close left</span>`}</span></li>`;
  }).join("");

  // 4. Nominations: drain money early with players the room overrates; your cheap targets late.
  // Pick kickers sell in order (the first kicker nominated is the 1.01, then the 1.02...), so the
  // only pick you can put up is the next one.
  const nextPick = lots.filter((a) => a.kind === "pick" && !L.sold.has(a.id)).sort((x, y) => x.overall - y.overall)[0];
  const nominable = (a) => a.kind !== "pick" || (nextPick && a.id === nextPick.id);
  const drain = lots.filter((a) => nominable(a) && !L.sold.has(a.id) && !targeted.has(a.id) && a.base >= 35 && a.edge < 0)
    .sort((x, y) => x.edge - y.edge || y.base - x.base).slice(0, 8);
  const late = counted.filter((x) => live(x.a) <= 30 && nominable(x.a)).map((x) => x.a).sort((x, y) => live(x) - live(y)).slice(0, 8);
  const nomItem = (a, note) => `<li><span><span class="pos pos-${a.pos}">${a.pos === "PICK" ? "K" : a.pos}</span> ${esc(a.name)}</span><span class="small muted">${note}</span></li>`;

  // 5. Money watch: who can outbid you on your biggest targets.
  const big = counted.slice().sort((x, y) => (y.t.max || live(y.a)) - (x.t.max || live(x.a))).slice(0, 3);
  const rivals = teams.filter((t) => !me || t.i !== me.i);
  const watch = big.map(({ t, a }) => {
    const mx = t.max || live(a), can = rivals.filter((r) => r.maxBid > mx);
    return `<li style="flex-wrap:wrap;gap:2px 8px"><span><b>${esc(a.name)}</b> <span class="muted">your max ${tfMoney(mx)}</span></span><span class="small">${can.length} of ${rivals.length} teams can go higher</span></li>`;
  }).join("");
  const wallets = rivals.slice().sort((x, y) => y.maxBid - x.maxBid).slice(0, 4).map((t) => `${esc(t.name)} ${tfMoney(Math.max(0, t.maxBid))}`).join(" · ");

  // 6. Villains comps: the 2027 picks then vs now, and the players whose price moved most.
  const vPicks = A.all.filter((a) => a.kind === "pick" && a.vil && a.overall <= 20).sort((x, y) => x.overall - y.overall).map((a) =>
    `<li><span><b>${a.name.replace(/^2027 | pick$/g, "")}</b> <span class="muted small">paid $${a.vil.paid} of $1,000</span></span><span class="small">${tfMoney(a.vil.then)} → <b>${tfMoney(a.vil.now)}</b> <span class="up">+${Math.round((a.vil.now / a.vil.then - 1) * 100)}%</span> · plan ${tfMoney(a.base)}</span></li>`).join("");
  const movers = A.all.filter((a) => a.kind === "player" && a.vil && a.vil.paid >= 30);
  const mv = (xs) => xs.map((a) => `<li><span><span class="pos pos-${a.pos}">${a.pos}</span> ${esc(a.name)} <span class="muted small">paid $${a.vil.paid}</span></span><span class="small">${tfMoney(a.vil.then)} → <b>${tfMoney(a.vil.now)}</b> <span class="${a.vil.ratio >= 1 ? "up" : "down"}">${a.vil.ratio >= 1 ? "+" : "−"}${Math.abs(Math.round((Math.pow(a.vil.ratio, TF_VILLAINS.exp) - 1) * 100))}%</span> · plan ${tfMoney(a.base)}</span></li>`).join("");
  const up = mv(movers.slice().sort((x, y) => y.vil.ratio - x.vil.ratio).slice(0, 8)), down = mv(movers.slice().sort((x, y) => x.vil.ratio - y.vil.ratio).slice(0, 8));
  const plan = tg.map((x) => `${x.a.kind === "pick" ? x.a.name.replace(/^2027 | pick$/g, "") : x.a.name}, ${x.t.max || live(x.a)}, ${x.t.tier || "want"}`).join("\n");
  const rules = TF_WAR_RULES.map(([h, b]) => `<li style="display:block"><b>${h}.</b> <span class="muted">${b}</span></li>`).join("");
  return `
  <div class="card" id="tf-war" style="margin:12px 0">
    <h3 style="margin-top:0">War room</h3>
    <p class="muted">The game plan for this auction: one star (a hero) plus mid-priced value, built to win in 2027 and stay young. The research and the Boneyard auction both say a deep 14-team superflex roster punishes stars-and-scrubs: the $1 bench here starts nobody, and with 28 QBs starting, a QB you can't afford is a zero. Everything below reprices as you star targets and log sales.</p>
    <div class="grid-2" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:12px">
      <div><h4 style="margin:4px 0">Budget split <span class="muted small">you (green) / room (grey), % of $${TF.budget}</span></h4><ul>${splitRows}</ul>
        ${meTot ? `<p class="small muted" style="margin:4px 0">${tfMoney(meTot)} planned on ${mine.length} players and picks${won.length ? `, ${won.length} already won` : ""}.</p><ul>${checks}</ul>` : `<p class="muted small">Star some targets in the Draft planner and your split shows up here.</p>`}</div>
      <div><h4 style="margin:4px 0">Money watch</h4>
        ${watch ? `<ul>${watch}</ul>` : `<p class="muted small">Your three biggest targets show here with how many teams can still outbid you.</p>`}
        <p class="small muted">Biggest wallets now: ${wallets}. ${s.sales.length ? `Unsold prices are running ${Math.round((L.factor - 1) * 100)}% against plan.` : `Before the first sale every team can bid up to ${tfMoney(TF.budget - TF_SPOTS + 1)}.`}</p></div>
    </div>
    <details open><summary><b>Tiers by position</b> <span class="muted small">what's left, live price range, your targets (★), and tier cliffs</span></summary>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px;margin-top:8px">${tierRows}</div></details>
    <details ${pivots ? "open" : ""}><summary><b>Pivot map</b> <span class="muted small">if a target goes past your max, chase these next</span></summary>
      ${pivots ? `<ul>${pivots}</ul><p class="muted small">Your Backups at that position come first, then the best healthy players at or under your max, by projected 2027 points and edge.</p>` : `<p class="muted small">Star targets with a max bid and each one gets its fallbacks here.</p>`}</details>
    <details><summary><b>Nomination plan</b></summary>
      <p class="small muted" style="margin:6px 0 2px">Early, to drain money: players you don't want that the room overrates (Plan $ above Fair $). Bid them only up to Fair $, so any bargain lands with you.</p>
      <ul>${drain.map((a) => nomItem(a, `plan ${tfMoney(a.base)} · fair ${tfMoney(a.fair)}`)).join("") || `<li class="muted">none left</li>`}</ul>
      <p class="small muted" style="margin:8px 0 2px">Late, once the top tiers are gone and money is tight: your own cheaper targets.</p>
      <ul>${late.map((a) => nomItem(a, `~${tfMoney(live(a))}`)).join("") || `<li class="muted">star some $30-and-under targets</li>`}</ul>
      <p class="small muted">Your star targets: let someone else nominate them when you can, or put them up when two big wallets are tied up on other lots.</p>
      <p class="small muted">Pick kickers sell in order: the first kicker nominated is the 1.01, the next the 1.02, and so on${nextPick ? `, so the next kicker up is the <b>${esc(nextPick.name.replace(/^2027 | pick$/g, ""))}</b> (~${tfMoney(live(nextPick))})` : ""}. To land a pick you want, nominate kickers until it's next, or wait for others to.</p></details>
    <details><summary><b>Villains comps</b> <span class="muted small">a 14-team $1,000 startup auction from September, moved to today</span></summary>
      <p class="small muted">Dynasty Villains ran the same kind of startup in September: 14 teams, superflex, and 56 kickers standing in for the 2027 picks. Its prices are halved to TF's $500, adjusted for scoring (Villains is full PPR with RBs at 1.25 and TEs at 2.0 per catch and no first-down bonus, so each player moves by his points here against his points there), then moved by how each player's or pick's market value changed from late August to now (DynastyProcess). Arrows read "TF price then → TF price today". The kickers are matched to picks by price, highest = 1.01, since the board doesn't say which was which. Plan $ blends these in (${Math.round(TF_VILLAINS.pickWeight * 100)}% for picks, ${Math.round(TF_VILLAINS.playerWeight * 100)}% for players), and its price-by-rank shape gets ${Math.round(TF_VILLAINS.curveWeight * 100)}% of the curve.</p>
      <p class="small" style="margin:6px 0 2px"><b>2027 picks: then and now.</b> <span class="muted">Every 2027 pick gained market value since August as the class came into focus: 1sts about +15-20%, 2nds and 3rds about +25% in price terms.</span></p>
      <ul>${vPicks}</ul>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:10px">
        <div><p class="small" style="margin:6px 0 2px"><b>Risers since September</b></p><ul>${up}</ul></div>
        <div><p class="small" style="margin:6px 0 2px"><b>Fallers since September</b></p><ul>${down}</ul></div></div></details>
    <details><summary><b>Rules of thumb</b> <span class="muted small">from the research</span></summary><ul>${rules}</ul>
      <p class="small muted">Sources: <a href="https://dynastyleaguefootball.com/2019/05/24/salary-cap-confidential-startup-auction-strategies/" target="_blank" rel="noopener">Dynasty League Football</a>, <a href="https://www.legendaryupside.com/a-legendary-dynasty-auction-draft-and-strategy/" target="_blank" rel="noopener">Legendary Upside</a>, <a href="https://fantasy.fangraphs.com/thinking-about-auctions-fast-and-slow-strategy" target="_blank" rel="noopener">FanGraphs</a>, <a href="https://www.thefantasyfootballers.com/analysis/superflex-auction-draft-roster-construction-strategies-fantasy-football/" target="_blank" rel="noopener">Fantasy Footballers</a>, <a href="https://www.fantasylife.com/articles/fantasy/auction-fantasy-football-strategy-budgeting-your-draft" target="_blank" rel="noopener">Fantasy Life</a>, plus The Boneyard's $500 startup.</p></details>
    ${tfMarketSection(A)}
    ${tfKtcSection(A)}
    <details><summary><b>Load or copy a plan</b> <span class="muted small">move your targets between your phone and computer</span></summary>
      <p class="small muted">One per line: player or pick, max bid, priority (must, want or backup). Example: <code>Jaxon Smith-Njigba, 130, must</code> or <code>1.02, 62, backup</code>.</p>
      <textarea id="tf-plan-box" rows="6" style="width:100%">${esc(plan)}</textarea>
      <div class="toolbar"><button id="tf-plan-load" class="chip active">Load as my targets</button><button id="tf-plan-copy" class="chip">Copy</button><span id="tf-plan-msg" class="muted small">${esc(tfView.planMsg || "")}</span></div></details>
  </div>`;
}

function tfMarketSection(A) {
  const m = A.market;
  const top = A.all.filter((a) => a.kind === "player").sort((x, y) => y.base - x.base).slice(0, 12)
    .map((a) => `<li><span><span class="pos pos-${a.pos}">${a.pos}</span> ${esc(a.name)}</span><span class="small">likely <b>${tfMoney(a.base)}</b> (${Math.round((a.base / TF.budget) * 100)}%)${a.range ? ` · range ${tfMoney(a.range[0])}-${tfMoney(a.range[1])}` : ""} · was ${tfMoney(a.pre)}</span></li>`).join("");
  const p28 = (m.p28 || []).map((x) => `<li><span>${x.name}</span><span class="small"><b>${tfMoney(x.price)}</b></span></li>`).join("");
  return `<details><summary><b>Market anchors</b> <span class="muted small">top player ${Math.round(m.topShare * 1000) / 10}% of a budget · 2028 1st ${tfMoney(m.pick28)}</span></summary>
      <p class="small muted">Two things the room has told us. A 2028 1st has sold for $${m.pick28} of auction money, so the 2027 picks are scaled until an average 2028 1st (read off the 2027 1sts at ${Math.round(m.ratio * 100)}% of their value, from KTC's pick values when that board is in) costs that: picks ×${m.m.toFixed(2)}. And startup auctions run top-heavy (Villains: Gibbs 32% of a budget, Bowers 29%, Bijan and Chase 26%), so player prices are reshaped by a power curve (${m.p.toFixed(2)}) until ${m.tier && m.tier.length ? `the top tier (${m.tier.map(esc).join(", ")}) averages` : "the best player costs"} ${Math.round(m.topShare * 1000) / 10}% of $${TF.budget} ($${Math.round(m.topShare * TF.budget)}), each in his own order; the range reads the room from ${TF_MARKET.topRange[0] * 100}% (Villains-like) to ${TF_MARKET.topRange[1] * 100}% (the league chat's high guesses). The rest taper and the room still totals $${(TF.teams * TF.budget).toLocaleString()}, so mid-priced players come down.</p>
      ${m.kbase ? `<p class="small"><b>Room model is on</b> (your pasted KTC board is in): prices come from how the Villains auction room paid for value by position and age (fitted on its sales against draft-time values), today's KTC/DP/RosterAudit values and TF scoring. A ${m.kbase.anchor} costs ${tfMoney(m.kbase.price)} and the 336 lots add to $${m.kbase.total}; the top tier (${(m.tier || TF_MARKET.tier).map(esc).join(", ")}) averages ${Math.round(m.kbase.share * 1000) / 10}% of a budget. Ranges show where half of the held-out Villains sales of that size landed.</p>` : ""}
      <div class="toolbar"><label class="small">Top player % <input id="tf-mk-top" type="number" step="0.5" min="0" max="45" value="${Math.round(m.topShare * 1000) / 10}" style="width:64px"></label>
        <label class="small">2028 1st $ <input id="tf-mk-p28" type="number" step="1" min="0" value="${m.pick28}" style="width:64px"></label>
        <button id="tf-mk-save" class="chip active">Use these</button><button id="tf-mk-reset" class="chip">Defaults (${TF_MARKET.topShare * 100}%, $${TF_MARKET.pick28})</button></div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:10px">
        <div><p class="small" style="margin:6px 0 2px"><b>Top 12 players</b> <span class="muted">share of a $${TF.budget} budget</span></p><ul>${top}</ul></div>
        <div><p class="small" style="margin:6px 0 2px"><b>2028 picks at today's prices</b> <span class="muted">for auction-money trades</span></p><ul>${p28}</ul></div></div></details>`;
}

function tfKtcSection(A) {
  const k = A.ktc, d = (x) => new Date(x).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const moved = A.all.filter((a) => a.ktc && a.kind === "player" && Math.max(a.base, a.ktc.price) >= 8);
  const li = (a) => `<li><span><span class="pos pos-${a.pos}">${a.pos}</span> ${esc(a.name)}</span><span class="small">KTC ${tfMoney(a.ktc.price)} · ours ${tfMoney(a.ktc.before)} → plan <b>${tfMoney(a.base)}</b></span></li>`;
  const up = moved.slice().sort((x, y) => (y.ktc.price - y.ktc.before) - (x.ktc.price - x.ktc.before)).slice(0, 10).map(li).join("");
  const down = moved.slice().sort((x, y) => (x.ktc.price - x.ktc.before) - (y.ktc.price - y.ktc.before)).slice(0, 10).map(li).join("");
  const dv = A.devy;
  const dstatus = dv ? `KTC devy board from ${d(dv.date)} (${dv.n} players in the 2027 class) counts ${Math.round(dv.weight * 100)}% of each 2027 pick's Plan $: pick N gets the Nth prospect, Jeremiah Smith at the 1.01 valued like ${dv.ref}, the rest by KTC's gaps (power ${dv.gamma.toFixed(2)}).`
    : A.devyStale ? `Your KTC devy board is over ${TF_KTC.days} days old, so it no longer counts.` : "No devy board loaded: paste KTC's Devy Rankings the same way to price the 2027 picks by the class.";
  const dpicks = dv ? A.all.filter((a) => a.kind === "pick" && a.ktc && a.ktc.prospect && a.round === 1).sort((x, y) => x.overall - y.overall)
    .map((a) => `<li><span><b>${a.name.replace(/^2027 | pick$/g, "")}</b> ${esc(a.ktc.prospect)} <span class="muted small">${a.ktc.ppos}</span></span><span class="small">class ${tfMoney(a.ktc.price)} · ours ${tfMoney(a.ktc.before)} → plan <b>${tfMoney(a.base)}</b></span></li>`).join("") : "";
  const status = k ? `KTC board from ${d(k.date)} (${k.rows} players and picks) counts ${Math.round(k.weight * 100)}% of Plan $ today, fading to 0 by ${d(new Date(k.date).getTime() + TF_KTC.days * 864e5)}.`
    : A.ktcStale ? `Your pasted KTC board is over ${TF_KTC.days} days old, so it no longer counts. Paste a fresh one.` : "No KTC board loaded.";
  return `<details><summary><b>KTC board</b> <span class="muted small">paste today's crowdsourced values and devy class</span></summary>
      <p class="small muted">On keeptradecut.com open Dynasty Rankings (Superflex, TE+), select the whole list and paste it here (add more pages by pasting them all together). It stays in this browser only. KTC is how people see value, so it counts ${Math.round(TF_KTC.weight * 100)}% of Plan $ the day you paste it and fades over ${TF_KTC.days} days. Its values are read by order, so the room's total money doesn't change.</p>
      <p class="small"><b>${esc(status)}</b></p>
      <p class="small"><b>${esc(dstatus)}</b></p>
      ${dpicks ? `<p class="small" style="margin:6px 0 2px"><b>2027 1st round by the devy board</b></p><ul>${dpicks}</ul>` : ""}
      <textarea id="tf-ktc-box" rows="4" style="width:100%" placeholder="Paste the KTC rankings page here"></textarea>
      <div class="toolbar"><button id="tf-ktc-load" class="chip active">Use this board</button>${k || A.ktcStale || dv || A.devyStale ? `<button id="tf-ktc-clear" class="chip">Remove both</button>` : ""}<span id="tf-ktc-msg" class="muted small">${esc(tfView.ktcMsg || "")}</span></div>
      ${k ? `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:10px">
        <div><p class="small" style="margin:6px 0 2px"><b>KTC higher than our board</b></p><ul>${up}</ul></div>
        <div><p class="small" style="margin:6px 0 2px"><b>KTC lower than our board</b></p><ul>${down}</ul></div></div>` : ""}</details>`;
}

function tfWarBind(A, save) {
  const mks = $("#tf-mk-save");
  if (mks) mks.onclick = () => {
    const top = Number($("#tf-mk-top").value), p28 = Number($("#tf-mk-p28").value);
    localStorageSet(TF_MARKET.store, JSON.stringify({ topShare: top >= 0 ? top / 100 : TF_MARKET.topShare, pick28: p28 >= 0 ? p28 : TF_MARKET.pick28 }));
    save(() => {});
  };
  const mkr = $("#tf-mk-reset");
  if (mkr) mkr.onclick = () => { localStorageSet(TF_MARKET.store, ""); save(() => {}); };
  const kl = $("#tf-ktc-load");
  if (kl) kl.onclick = () => {
    const rows = tfKtcParse($("#tf-ktc-box").value);
    if (rows.length < 20) { $("#tf-ktc-msg").textContent = rows.length ? `Only found ${rows.length} entries. Copy the whole rankings list.` : "Couldn't read any players from that."; return; }
    localStorageSet(rows.devy ? TF_KTC.devyStore : TF_KTC.store, JSON.stringify({ date: new Date().toISOString(), rows: Array.from(rows) }));
    tfView.ktcMsg = rows.devy ? `Loaded the devy board: ${rows.filter((r) => r.year === 2027).length} players in the 2027 class.` : `Loaded ${rows.length} players and picks.`;
    save(() => {});
  };
  const kc = $("#tf-ktc-clear");
  if (kc) kc.onclick = () => { localStorageSet(TF_KTC.store, ""); localStorageSet(TF_KTC.devyStore, ""); tfView.ktcMsg = "Removed."; save(() => {}); };
  const load = $("#tf-plan-load");
  if (!load) return;
  load.onclick = () => {
    const { got, miss } = tfParsePlan(A, $("#tf-plan-box").value);
    if (!got.length) { $("#tf-plan-msg").textContent = "No players found in that list."; return; }
    tfView.planMsg = `Loaded ${got.length} target${got.length === 1 ? "" : "s"}.${miss.length ? ` Couldn't find: ${miss.join(", ")}.` : ""}`;
    save((x) => {
      const ids = new Set(got.map((g) => g.id));
      x.targets = got.map((g) => ({ id: g.id, max: g.max || Math.max(1, Math.round(A.byId.get(g.id).base)), tier: g.tier }));
      x.avoid = (x.avoid || []).filter((id) => !ids.has(id));
    });
  };
  $("#tf-plan-copy").onclick = async () => {
    const box = $("#tf-plan-box");
    try { await navigator.clipboard.writeText(box.value); $("#tf-plan-msg").textContent = "Copied. Paste it into Load or copy a plan on your other device."; }
    catch { box.select(); $("#tf-plan-msg").textContent = "Select the text and copy it."; }
  };
}

// ---------- Planner: targets, budget and lineups that adapt to the sales log ----------
// Your roster = what your team has won in the log + your targets (each at your max bid).
// The lineup builder fills TF's 11 starters (QB, 2 RB, 3 WR, TE, 3 FLEX, SF) by points
// per game in this league's scoring. "Complete my build" spends what's left on the open
// starter slots with a strategy, at live prices, then the 4 pick kicker spots and bench,
// keeping $1 for every other open spot and the 3-first cap. Every sale logged reprices it.
const TF_SLOTS = [["QB", ["QB"]], ["RB", ["RB"]], ["RB", ["RB"]], ["WR", ["WR"]], ["WR", ["WR"]], ["WR", ["WR"]], ["TE", ["TE"]],
  ["FLEX", ["RB", "WR", "TE"]], ["FLEX", ["RB", "WR", "TE"]], ["FLEX", ["RB", "WR", "TE"]], ["SF", ["QB", "RB", "WR", "TE"]]];
// Share of starter money per slot, from where Boneyard's money went (QB-heavy for superflex).
const TF_SLOT_W = { QB: 0.16, SF: 0.15, RB: 0.1, WR: 0.095, TE: 0.08, FLEX: 0.06 };
const TF_STRATS = {
  value: { label: "Best value", note: "Most fair value per dollar: lean into the Edge column.", score: (a, p) => a.fair - p + 0.25 * a.fair },
  win: { label: "Win now", note: "Points per game first, value second. Ages don't matter.", score: (a, p) => 4 * (a.ppg || 0) + 0.35 * a.fair - 0.35 * p },
  young: { label: "Young core", note: "Ages 25 and under plus picks, bought on fair value.", ok: (a) => a.kind === "pick" || (a.age || 99) <= 25, score: (a, p) => a.fair - 0.6 * p + 0.3 * a.fair },
  stars: { label: "Stars and scrubs", note: "Two elite lots up front, then $1-$10 starters.", stars: 2, score: (a, p) => a.fair - 0.5 * p },
  balanced: { label: "Balanced", note: "No lot over $80, priced half on market and half on our values, with players 30+ marked down.", cap: 80,
    score: (a, p) => ((a.fair + a.base) / 2) * (a.kind === "player" && (a.age || 0) >= 30 ? Math.max(0.4, 1 - 0.15 * ((a.age || 0) - 29)) : 1) - 0.8 * p },
};
function tfBestLineup(assets) {
  const left = assets.filter((a) => a.kind === "player" || a.lpos).map((a) => (a.lpos ? { ...a, pos: a.lpos } : a)).slice().sort((a, b) => (b.ppg || 0) - (a.ppg || 0) || b.fair - a.fair);
  const used = new Set();
  const order = [0, 1, 2, 3, 4, 5, 6, 10, 7, 8, 9]; // fill the one-position slots, then SF, then flex
  const slots = TF_SLOTS.map(([label]) => ({ label, a: null }));
  for (const i of order) {
    const a = left.find((x) => !used.has(x.id) && TF_SLOTS[i][1].includes(x.pos) && (i !== 10 || x.pos === "QB" || !left.some((q) => q.pos === "QB" && !used.has(q.id))));
    if (a) { used.add(a.id); slots[i].a = a; }
  }
  const bench = assets.filter((a) => !used.has(a.id));
  return { slots, bench, pts: slots.reduce((t, x) => t + (x.a?.ppg || 0), 0) };
}
function tfComplete(base, cash, open, firsts, pool, priceOf, key) {
  const st = TF_STRATS[key] || TF_STRATS.value;
  const roster = base.slice(), bought = [];
  let money = cash, spots = open, nFirsts = firsts;
  const ok = (a) => (!st.ok || st.ok(a)) && (a.kind !== "pick" || a.round > 1 || nFirsts < TF.firstCap);
  const take = (a) => { const p = priceOf(a); roster.push(a); bought.push(a); money -= p; spots -= 1; if (a.kind === "pick" && a.round === 1) nFirsts += 1; used.add(a.id); };
  const used = new Set(roster.map((a) => a.id));
  const picksHave = roster.filter((a) => a.kind === "pick").length;
  const pickNeed = Math.max(0, TF.kickerSpots - picksHave);
  // Starter slots still empty after what you already have.
  const empty = tfBestLineup(roster).slots.map((x, i) => (x.a ? null : i)).filter((i) => i != null);
  const reserve = () => Math.max(0, spots - 1); // $1 for every other open spot
  let wsum = empty.reduce((t, i) => t + TF_SLOT_W[TF_SLOTS[i][0]], 0) || 1;
  const benchShare = 0.1;
  let pot = Math.max(0, money - (spots - empty.length)) * (1 - benchShare);
  let starsLeft = Math.max(0, (st.stars || 0) - roster.filter((a) => a.kind === "player" && a.base >= 100).length);
  // Biggest slots first, so leftover money rolls down to the cheaper ones.
  empty.sort((x, y) => TF_SLOT_W[TF_SLOTS[y][0]] - TF_SLOT_W[TF_SLOTS[x][0]]).forEach((i) => {
    const w = TF_SLOT_W[TF_SLOTS[i][0]];
    let share = Math.max(1, (Math.max(0, pot) * w) / wsum);
    if (starsLeft > 0) share = Math.max(share, Math.min(money - reserve(), 150));
    else if (st.stars) share = Math.min(share, 10);
    if (st.cap) share = Math.min(share, st.cap);
    const cap = Math.max(1, Math.min(money - reserve(), share * 1.15 + 1));
    const fits = TF_SLOTS[i][0] === "SF" ? ["QB"] : TF_SLOTS[i][1]; // superflex: buy a QB for it
    const c = pool.filter((a) => !used.has(a.id) && a.kind === "player" && fits.includes(a.pos) && ok(a) && priceOf(a) <= cap)
      .sort((a, b) => st.score(b, priceOf(b)) - st.score(a, priceOf(a)))[0];
    wsum -= w;
    if (c) { pot -= priceOf(c); take(c); if (starsLeft > 0) starsLeft -= 1; } else { pot -= 0; }
  });
  // Pick kicker spots, then bench, with what's left.
  for (let k = 0; k < pickNeed && spots > 0; k++) {
    const cap = Math.max(1, Math.min(money - reserve(), (money - reserve()) * 0.35));
    const c = pool.filter((a) => !used.has(a.id) && a.kind === "pick" && ok(a) && priceOf(a) <= cap).sort((a, b) => st.score(b, priceOf(b)) - st.score(a, priceOf(a)))[0];
    if (c) take(c); else break;
  }
  // A third QB for byes and injuries: 28 of 32 NFL starters are rostered as starters here.
  if (spots > 0 && roster.filter((a) => a.pos === "QB").length < 3) {
    const cap = Math.min(money - reserve(), Math.max(1, (money - reserve()) * 0.4));
    const c = pool.filter((a) => !used.has(a.id) && a.pos === "QB" && ok(a) && priceOf(a) <= cap).sort((a, b) => st.score(b, priceOf(b)) - st.score(a, priceOf(a)))[0];
    if (c) take(c);
  }
  while (spots > 0) {
    const cap = money - reserve();
    if (cap < 2) break;
    const c = pool.filter((a) => !used.has(a.id) && ok(a) && priceOf(a) >= 2 && priceOf(a) <= Math.min(cap, Math.max(2, cap * 0.5)))
      .sort((a, b) => (b.fair - priceOf(b)) - (a.fair - priceOf(a)))[0];
    if (!c) break;
    take(c);
  }
  const darts = Math.max(0, spots);
  money -= darts;
  return { roster, bought, darts, left: money, lineup: tfBestLineup(roster) };
}

function tfPlanner(s, A, teams, L) {
  const me = s.mine != null ? teams[s.mine] : null;
  const priceLive = (a) => Math.max(1, Math.round(L.live.get(a.id) ?? a.base));
  const won = me ? me.players.concat(me.picks).map((a) => ({ ...a, paid: a.price })) : [];
  const targets = (s.targets || []).filter((t) => t.tier !== "backup").map((t) => ({ t, a: A.byId.get(t.id) })).filter((x) => x.a && !L.sold.has(x.a.id));
  const tgtCost = targets.reduce((t, x) => t + (x.t.max || priceLive(x.a)), 0);
  const cash = me ? me.left : TF.budget;
  const open = me ? me.open : TF_SPOTS;
  const free = cash - tgtCost - Math.max(0, open - targets.length);
  const base = won.concat(targets.map((x) => ({ ...x.a, paid: x.t.max || priceLive(x.a), target: true })));
  const firsts = base.filter((a) => a.kind === "pick" && a.round === 1).length;
  const avoid = new Set(s.avoid || []);
  const pool = A.all.filter((a) => !L.sold.has(a.id) && !avoid.has(a.id) && !base.some((b) => b.id === a.id));
  const plans = Object.keys(TF_STRATS).map((k) => ({ k, ...tfComplete(base, cash - tgtCost, open - targets.length, firsts, pool, priceLive, k) }));
  const sel = plans.find((p) => p.k === s.strategy) || plans[0];
  // Two contrasting finishes beside yours: young core and win now (or value when you picked one of those).
  const others = ["young", "win", "value"].filter((k) => k !== sel.k).slice(0, 2).map((k) => plans.find((p) => p.k === k));
  const cost = (p) => p.bought.reduce((t, a) => t + priceLive(a), 0) + p.darts;
  const fairOf = (p) => p.roster.reduce((t, a) => t + a.fair, 0) + p.darts;
  const tag = (a) => (a.paid != null && !a.target ? `<span class="muted">won ${tfMoney(a.paid)}</span>` : a.target ? `<span class="muted">target ≤${tfMoney(a.paid)}</span>` : `<span class="muted">~${tfMoney(priceLive(a))}</span>`);
  const lineupHtml = (p, title, sub) => {
    const lu = p.lineup;
    const st = lu.slots.map((x) => `<li class="starter"><span><span class="pos pos-${x.a ? x.a.pos : ""}">${x.label}</span> ${x.a ? esc(x.a.name) : `<span class="muted">empty</span>`}</span><span title="${esc(x.a?.why || "")}">${x.a ? `${x.a.ppg26 ? `<span class="muted">${x.a.ppg26.toFixed(1)}→</span>` : ""}${(x.a.ppg || 0).toFixed(1)} · ${tag(x.a)}` : ""}</span></li>`).join("");
    const bn = lu.bench.filter((a) => !lu.slots.some((x) => x.a && x.a.id === a.id)).map((a) => `<li><span><span class="pos pos-${a.pos}">${a.pos === "PICK" ? "K" : "BN"}</span> ${esc(a.name)}</span><span title="${esc(a.why || "")}">${a.ppg ? `${(a.ppg || 0).toFixed(1)} · ` : ""}${tag(a)}</span></li>`).join("");
    const c = cost(p) + tgtCost, f = fairOf(p);
    return `<div class="card"><h4 style="margin:0 0 2px">${title}</h4><p class="muted" style="margin:0 0 6px">${sub}</p>
      <ul>${st}</ul><p class="muted" style="margin:6px 0 2px">Bench and picks</p><ul>${bn}${p.darts ? `<li><span class="muted">${p.darts} more at $1</span><span>${tfMoney(p.darts)}</span></li>` : ""}</ul>
      <ul><li><span><b>${lu.pts.toFixed(1)} pts/wk</b> 2027 starters</span><span>spend ${tfMoney(c)} · fair ${tfMoney(f)} <span class="${f >= c ? "up" : "down"}">${f >= c ? "+" : "−"}${tfMoney(Math.abs(f - c))}</span></span></li>
      <li><span class="muted">Left over</span><span>${tfMoney(Math.max(0, p.left))}</span></li></ul></div>`;
  };
  const tRows = targets.map(({ t, a }) => {
    const lp = priceLive(a), mx = t.max || lp;
    return `<li><span><span class="pos pos-${a.pos}">${a.pos}</span> <b>${esc(a.name)}</b> <span class="muted">plan ${tfMoney(a.base)} · live ${tfMoney(lp)} · fair ${tfMoney(a.fair)}</span></span>
      <span><input class="tf-tmax" data-id="${esc(a.id)}" type="number" min="1" value="${mx}" style="width:70px" aria-label="Max bid for ${esc(a.name)}" />
      <span class="${mx > lp * 1.1 ? "down" : mx < lp * 0.9 ? "muted" : "up"}" title="Your max against the live price">${mx >= lp ? "+" : "−"}${tfMoney(Math.abs(mx - lp))}</span>
      <button class="chip tf-tdel" data-id="${esc(a.id)}" title="Remove target">×</button></span></li>`;
  }).join("");
  const gone = (s.targets || []).filter((t) => L.sold.has(t.id)).map((t) => A.byId.get(t.id)).filter(Boolean);
  const stratChips = Object.entries(TF_STRATS).map(([k, v]) => `<button class="chip ${sel.k === k ? "active" : ""}" data-strat="${k}">${v.label}</button>`).join("");
  const sugg = sel.bought.filter((a) => a.kind === "player").slice(0, 8).map((a) => `<button class="chip tf-tadd" data-id="${esc(a.id)}" title="Add as a target">+ ${esc(a.name)} ~${tfMoney(priceLive(a))}</button>`).join("");
  return `
    <h3>Finish the build</h3>
    ${me ? "" : `<p class="muted">Pick your team under Teams below so the planner uses your money, spots and wins. Until then it plans a fresh $${TF.budget}, ${TF_SPOTS}-spot roster.</p>`}
    <div class="stats">
      <div><label>Money left</label><b>${tfMoney(cash)}</b></div>
      <div><label>On targets</label><b>${tfMoney(tgtCost)}</b></div>
      <div><label>$1 reserve</label><b>${tfMoney(Math.max(0, open - targets.length))}</b></div>
      <div><label>Free to spend</label><b class="${free < 0 ? "down" : "up"}">${tfMoney(free)}</b></div>
      <div><label>Open spots</label><b>${open}</b></div>
      <div><label>1sts (cap ${TF.firstCap})</label><b class="${firsts > TF.firstCap ? "down" : ""}">${firsts}</b></div>
    </div>
    ${free < 0 ? `<p class="down">Your targets cost more than you can spend. Lower a max bid or drop a target.</p>` : ""}
    ${tRows ? "" : `<p class="muted">No targets yet. Star players in the Draft planner above, or tap a suggestion below.</p>`}
    ${gone.length ? `<p class="muted">Sold to someone else: ${gone.map((a) => esc(a.name)).join(", ")}. The plan has moved on without them.</p>` : ""}
    ${(s.avoid || []).length ? `<p class="muted">Avoiding: ${(s.avoid || []).map((id) => A.byId.get(id)).filter(Boolean).map((a) => `<button class="chip tf-xdel" data-id="${esc(a.id)}">${esc(a.name)} ×</button>`).join(" ")}</p>` : ""}
    <div class="toolbar"><span class="muted">Strategy</span><div class="chips">${stratChips}</div></div>
    <p class="muted">${esc(TF_STRATS[sel.k].note)} It fills your open starter slots first (biggest slots get the most money), then your ${TF.kickerSpots} pick spots and bench, keeping $1 for each spot left. Prices are live and the plan reruns after every sale you log. Lineups use projected 2027 points per game (2026 → 2027 shown; tap a number for the reasons: level, role, age, regression, year-2 jump, market news, availability), and each 2027 pick plays as the prospect likely at that slot.</p>
    ${sugg ? `<div class="chips">${sugg}</div>` : ""}
    <div class="cols">${lineupHtml(sel, `${TF_STRATS[sel.k].label} plan`, "Your wins and targets, completed at live prices")}
      ${others.map((p) => lineupHtml(p, TF_STRATS[p.k].label, "Same targets, another way to finish")).join("")}</div>`;
}


// ---------- Draft planner: a filterable board you star targets from, beside the lineup
// those targets make. Each target has a max bid and a priority: Must have and Want count
// toward your budget and lineup; Backup is a fallback you'd chase if a target goes
// elsewhere (listed under its position, not counted). Open starter slots show what the
// chosen strategy would buy there at live prices, so the lineup is always whole.
const TF_PRIO = [["must", "Must have"], ["want", "Want"], ["backup", "Backup"]];
function tfDeskRows(s, A, L) {
  const f = tfView.d, q = f.q.trim().toLowerCase();
  const tg = new Map((s.targets || []).map((t) => [t.id, t]));
  const avoid = new Set(s.avoid || []);
  const live = (a) => Math.max(1, Math.round(L.live.get(a.id) ?? a.base));
  const maxP = Number(f.max) || 0, maxAge = Number(f.age) || 0;
  let rows = A.all.filter((a) => !L.sold.has(a.id)
    && (f.pos === "ALL" || a.pos === f.pos)
    && (!q || a.name.toLowerCase().includes(q) || (a.team || "").toLowerCase() === q)
    && (!maxP || live(a) <= maxP)
    && (!maxAge || a.kind === "pick" || (a.age || 99) <= maxAge)
    && (f.only === "all" ? !avoid.has(a.id) : f.only === "targets" ? tg.has(a.id) : f.only === "avoid" ? avoid.has(a.id) : f.only === "edge" ? a.edge >= 3 && !avoid.has(a.id) : true));
  const key = { plan: (a) => -a.base, edge: (a) => -a.edge, ppg: (a) => -(a.ppg || 0), age: (a) => a.age || 99, value: (a) => -a.value }[f.sort] || ((a) => -a.base);
  rows.sort((a, b) => key(a) - key(b) || a.rank - b.rank);
  const total = rows.length;
  rows = rows.slice(0, f.limit);
  const html = rows.map((a) => {
    const t = tg.get(a.id), lp = live(a);
    return `<tr class="${t ? "mine-row" : ""}" data-id="${esc(a.id)}">
      <td><button class="chip tf-star ${t ? "active" : ""}" data-id="${esc(a.id)}" title="${t ? "Remove target" : "Add as a target"}" aria-label="${t ? "Remove" : "Add"} ${esc(a.name)}">${t ? "★" : "☆"}</button></td>
      <td class="name" style="white-space:normal"><b>${esc(a.name)}</b><br><span class="muted small"><span class="pos pos-${a.pos}">${a.pos}</span> ${esc(a.team || "")}${a.age ? ` · ${Number(a.age).toFixed(0)}` : ""}${a.ppg ? ` · ${a.ppg.toFixed(1)} ppg` : ""}</span></td>
      <td class="num"><b>${tfMoney(lp)}</b>${Math.abs(lp - a.base) >= 1 ? `<br><span class="muted small">plan ${tfMoney(a.base)}</span>` : ""}</td>
      <td class="num hide-sm muted">${tfMoney(a.fair)}</td>
      <td class="num ${a.edge >= 3 ? "up" : a.edge <= -3 ? "down" : "muted"}">${a.edge >= 0 ? "+" : "−"}${tfMoney(Math.abs(a.edge))}</td>
      <td>${t ? `<input class="tf-dmax" data-id="${esc(a.id)}" type="number" min="1" inputmode="numeric" value="${t.max || lp}" style="width:62px" aria-label="Max bid" />
        <select class="tf-dprio" data-id="${esc(a.id)}" aria-label="Priority">${TF_PRIO.map(([k, l]) => `<option value="${k}" ${(t.tier || "want") === k ? "selected" : ""}>${l}</option>`).join("")}</select>`
        : `<button class="chip tf-davoid" data-id="${esc(a.id)}" title="${avoid.has(a.id) ? "Stop avoiding" : "Never plan for this one"}">${avoid.has(a.id) ? "Unavoid" : "Avoid"}</button>`}</td></tr>`;
  }).join("");
  return { html, total, shown: rows.length };
}

function tfDesk(s, A, teams, L) {
  const f = tfView.d;
  const me = s.mine != null ? teams[s.mine] : null;
  const live = (a) => Math.max(1, Math.round(L.live.get(a.id) ?? a.base));
  const won = me ? me.players.concat(me.picks).map((a) => ({ ...a, paid: a.price, won: true })) : [];
  const all = (s.targets || []).map((t) => ({ t, a: A.byId.get(t.id) })).filter((x) => x.a && !L.sold.has(x.a.id));
  const counted = all.filter((x) => (x.t.tier || "want") !== "backup");
  const backups = all.filter((x) => x.t.tier === "backup");
  const cash = me ? me.left : TF.budget, open = me ? me.open : TF_SPOTS;
  const committed = counted.reduce((t, x) => t + (x.t.max || live(x.a)), 0);
  const reserve = Math.max(0, open - counted.length);
  const free = cash - committed - reserve;
  const mine = won.concat(counted.map((x) => ({ ...x.a, paid: x.t.max || live(x.a), target: true, tier: x.t.tier || "want" })));
  const avoid = new Set(s.avoid || []);
  const pool = A.all.filter((a) => !L.sold.has(a.id) && !avoid.has(a.id) && !mine.some((b) => b.id === a.id));
  const firsts = mine.filter((a) => a.kind === "pick" && a.round === 1).length;
  const plan = tfComplete(mine, cash - committed, open - counted.length, firsts, pool, live, s.strategy || "value");
  const own = tfBestLineup(mine);
  const ownPts = own.pts;
  const ids = new Set(mine.map((a) => a.id));
  const tag = (a) => a.won ? `<span class="up small">won ${tfMoney(a.paid)}</span>` : a.target ? `<span class="small ${a.tier === "must" ? "up" : ""}">${a.tier === "must" ? "must" : "want"} ≤${tfMoney(a.paid)}</span>` : `<span class="muted small">suggested ~${tfMoney(live(a))}</span>`;
  const slotRow = (x) => {
    const a = x.a, sugg = a && !ids.has(a.id);
    return `<li class="starter" style="${sugg ? "opacity:.6" : ""}"><span><span class="pos pos-${x.label === "SF" ? "SF" : x.label === "FLEX" ? "FLEX" : x.label}">${x.label}</span> ${a ? `${sugg ? "<i>" : "<b>"}${esc(a.name)}${sugg ? "</i>" : "</b>"}` : `<span class="muted">open</span>`}</span>
      <span>${a ? `${(a.ppg || 0).toFixed(1)} · ${tag(a)}` : ""}</span></li>`;
  };
  const posCount = (p) => mine.filter((a) => a.pos === p).length;
  const bench = mine.filter((a) => !own.slots.some((x) => x.a && x.a.id === a.id));
  const byPos = {};
  backups.forEach((x) => (byPos[x.a.pos] = byPos[x.a.pos] || []).push(x.a));
  const used = TF.budget - cash + committed;
  const pct = Math.max(0, Math.min(100, (100 * used) / TF.budget));
  const R = tfDeskRows(s, A, L);
  const posChips = ["ALL", "QB", "RB", "WR", "TE", "PICK"].map((p) => `<button class="chip ${f.pos === p ? "active" : ""}" data-dpos="${p}">${p === "ALL" ? "All" : p === "PICK" ? "Picks" : p}</button>`).join("");
  const onlyChips = [["all", "Everyone"], ["targets", `My targets (${all.length})`], ["edge", "Bargains"], ["avoid", `Avoided (${(s.avoid || []).length})`]]
    .map(([k, l]) => `<button class="chip ${f.only === k ? "active" : ""}" data-donly="${k}">${l}</button>`).join("");
  const sortSel = [["plan", "Price"], ["edge", "Best edge"], ["ppg", "2027 points"], ["value", "Value"], ["age", "Youngest"]]
    .map(([k, l]) => `<option value="${k}" ${f.sort === k ? "selected" : ""}>${l}</option>`).join("");
  return `
  <h3>Draft planner</h3>
  <p class="muted">Star anyone to make them a target, set your max bid and how badly you want them. Your lineup (beside the board, or below it on a phone) fills in as you go; grey names are what the ${esc((TF_STRATS[s.strategy] || TF_STRATS.value).label.toLowerCase())} strategy would buy for the slots you haven't planned (change it under Finish the build). Backups don't count toward your money, they're who you chase if a target goes elsewhere.</p>
  <div class="tf-deskbar card small"><span><b>${own.slots.filter((x) => x.a).length}/11</b> starters planned · ${ownPts.toFixed(1)} pts/wk</span><span class="${free < 0 ? "down" : "up"}"><b>${tfMoney(free)}</b> free</span><a href="#tf-lineup">Lineup ↓</a></div>
  <div class="tf-desk">
    <div class="tf-desk-main">
      <div class="toolbar" style="flex-wrap:wrap"><div class="chips">${posChips}</div></div>
      <div class="toolbar" style="flex-wrap:wrap"><div class="chips">${onlyChips}</div></div>
      <div class="toolbar" style="flex-wrap:wrap">
        <input id="tf-dq" type="search" placeholder="Search name or NFL team" value="${esc(f.q)}" style="flex:1 1 220px;min-width:0" />
        <label class="muted small">Max $ <input id="tf-dmaxp" type="number" min="1" inputmode="numeric" value="${esc(f.max)}" style="width:62px" /></label>
        <label class="muted small">Age ≤ <input id="tf-dage" type="number" min="20" inputmode="numeric" value="${esc(f.age)}" style="width:52px" /></label>
        <label class="muted small">Sort <select id="tf-dsort">${sortSel}</select></label>
      </div>
      <div class="table-wrap" id="tf-desk-wrap" style="max-height:70vh;overflow:auto"><table id="tf-desk-board"><thead><tr><th></th><th>Player</th><th class="num" title="Live price (plan price under it when the room has moved it)">Live $</th><th class="num hide-sm" title="What our engine says he's worth">Fair $</th><th class="num" title="Fair minus plan: plus is a likely bargain">Edge</th><th>Your bid</th></tr></thead>
        <tbody id="tf-desk-rows">${R.html}</tbody></table></div>
      <p class="muted small" id="tf-desk-count">${R.shown} of ${R.total} shown${R.total > R.shown ? ` <button class="chip" id="tf-dmore">Show more</button>` : ""}</p>
    </div>
    <aside class="tf-desk-side card" id="tf-lineup">
      <h4 style="margin:0 0 6px">Your lineup <span class="muted">· ${ownPts.toFixed(1)} pts/wk planned${plan.lineup.pts > ownPts + 0.05 ? `, ${plan.lineup.pts.toFixed(1)} filled` : ""}</span></h4>
      <div style="height:8px;border-radius:4px;background:var(--hi);overflow:hidden;margin:4px 0"><div style="height:100%;width:${pct}%;background:${free < 0 ? "var(--bad)" : "var(--green)"}"></div></div>
      <p class="small" style="margin:0 0 8px">${tfMoney(used)} of ${tfMoney(TF.budget)} planned · <b class="${free < 0 ? "down" : "up"}">${tfMoney(free)} free</b> <span class="muted">after $1 for ${reserve} other spot${reserve === 1 ? "" : "s"}</span></p>
      ${free < 0 ? `<p class="down small">Over budget: lower a max bid or move someone to Backup.</p>` : ""}
      <ul>${plan.lineup.slots.map(slotRow).join("")}</ul>
      <p class="muted small" style="margin:8px 0 2px">Bench and picks (${bench.length})</p>
      <ul>${bench.map((a) => `<li><span><span class="pos pos-${a.pos}">${a.pos === "PICK" ? "K" : a.pos}</span> ${esc(a.name)}</span><span>${a.ppg ? `${a.ppg.toFixed(1)} · ` : ""}${tag(a)}</span></li>`).join("") || `<li class="muted">none yet</li>`}</ul>
      ${backups.length ? `<p class="muted small" style="margin:8px 0 2px">Backups</p><ul>${Object.entries(byPos).map(([p, xs]) => `<li><span><span class="pos pos-${p}">${p}</span> ${xs.map((a) => esc(a.name)).join(", ")}</span><span class="muted small">~${tfMoney(xs.reduce((t, a) => t + live(a), 0) / xs.length)} avg</span></li>`).join("")}</ul>` : ""}
      <p class="small muted" style="margin:8px 0 0">QB ${posCount("QB")} · RB ${posCount("RB")} · WR ${posCount("WR")} · TE ${posCount("TE")} · Picks ${posCount("PICK")} (1sts ${firsts}/${TF.firstCap}) · ${mine.length} of ${TF_SPOTS} spots</p>
      ${firsts > TF.firstCap ? `<p class="down small">That's more than ${TF.firstCap} firsts; the cap voids the extra one.</p>` : ""}
    </aside>
  </div>`;
}

function tfDeskBind(el, A, L, save0, s) {
  const redraw = () => safely("auction", renderAuction);
  const f = tfView.d;
  // Starring redraws the tab; keep the board where it was scrolled.
  const wrap = $("#tf-desk-wrap");
  if (wrap && f.scroll) wrap.scrollTop = f.scroll;
  const save = (fn) => { if (wrap) f.scroll = wrap.scrollTop; save0(fn); };
  const live = (id) => { const a = A.byId.get(id); return a ? Math.max(1, Math.round(L.live.get(id) ?? a.base)) : 1; };
  const bindRows = () => {
    el.querySelectorAll(".tf-star").forEach((b) => (b.onclick = () => save((x) => {
      const has = (x.targets || []).some((t) => t.id === b.dataset.id);
      x.targets = has ? x.targets.filter((t) => t.id !== b.dataset.id) : (x.targets || []).concat([{ id: b.dataset.id, max: live(b.dataset.id), tier: "want" }]);
      x.avoid = (x.avoid || []).filter((id) => id !== b.dataset.id);
    })));
    el.querySelectorAll(".tf-davoid").forEach((b) => (b.onclick = () => save((x) => {
      const has = (x.avoid || []).includes(b.dataset.id);
      x.avoid = has ? x.avoid.filter((id) => id !== b.dataset.id) : [...new Set((x.avoid || []).concat(b.dataset.id))];
    })));
    el.querySelectorAll(".tf-dmax").forEach((inp) => inp.addEventListener("change", () => save((x) => { const t = (x.targets || []).find((y) => y.id === inp.dataset.id); if (t) t.max = Math.max(1, Math.round(Number(inp.value)) || 1); })));
    el.querySelectorAll(".tf-dprio").forEach((sel) => sel.addEventListener("change", () => save((x) => { const t = (x.targets || []).find((y) => y.id === sel.dataset.id); if (t) t.tier = sel.value; })));
  };
  // Typing filters redraw just the board, so the box keeps focus.
  const rows = () => {
    const R = tfDeskRows(tfLoad(), A, L);
    $("#tf-desk-rows").innerHTML = R.html;
    $("#tf-desk-count").innerHTML = `${R.shown} of ${R.total} shown${R.total > R.shown ? ` <button class="chip" id="tf-dmore">Show more</button>` : ""}`;
    bindMore(); bindRows();
  };
  const bindMore = () => { const m = $("#tf-dmore"); if (m) m.onclick = () => { f.limit += 120; rows(); }; };
  $("#tf-dq").addEventListener("input", (e) => { f.q = e.target.value; f.limit = 80; rows(); });
  $("#tf-dmaxp").addEventListener("input", (e) => { f.max = e.target.value; rows(); });
  $("#tf-dage").addEventListener("input", (e) => { f.age = e.target.value; rows(); });
  $("#tf-dsort").onchange = (e) => { f.sort = e.target.value; rows(); };
  el.querySelectorAll("[data-dpos]").forEach((b) => (b.onclick = () => { f.pos = b.dataset.dpos; f.limit = 80; f.scroll = 0; redraw(); }));
  el.querySelectorAll("[data-donly]").forEach((b) => (b.onclick = () => { f.only = b.dataset.donly; f.limit = 80; f.scroll = 0; redraw(); }));
  bindMore(); bindRows();
}

async function renderAuction() {
  const el = $("#auction");
  if (!el) return;
  if (!tfData) {
    el.innerHTML = `<p class="muted">Loading values…</p>`;
    try { tfData = await (tfLoading ||= getJSON(`data/${TF.source}.json`)); }
    catch (e) { el.innerHTML = `<p class="error">Couldn't load player values (${esc(e.message)}).</p>`; tfLoading = null; return; }
  }
  if (!tfDevy) {
    try {
      const dv = await getJSON("devy.json");
      tfDevy = new Map(Object.values(dv.classes || {}).flat().map((r) => [String(r.name || "").toLowerCase().replace(/[^a-z]/g, ""), r]));
    } catch (e) { tfDevy = new Map(); console.error(`devy notes: ${e.message || e}`); }
  }
  if (!tfMirage) {
    try {
      const rows = await sleeperGet(`draft/${TF_MIRAGE_DRAFT}/picks`);
      const players = new Map(), picks = [];
      (rows || []).sort((a, b) => a.pick_no - b.pick_no).forEach((r) => {
        if ((r.metadata || {}).position === "K") picks.push(r.pick_no); else players.set(String(r.player_id), r.pick_no);
      });
      tfMirage = { players, picks: picks.slice(0, 48) };
    } catch (e) { tfMirage = { players: new Map(), picks: [] }; console.error(`mirage draft: ${e.message || e}`); }
  }
  await tfSyncMembers();
  const s = tfLoad();
  const fromSleeper = (i) => !!tfLeague.names[i];
  tfLeague.names.forEach((n, i) => { if (n) s.names[i] = n; });
  if (s.mine == null && tfLeague.me != null) s.mine = tfLeague.me;
  const joined = tfLeague.names.filter(Boolean).length;
  const A = tfAssets(tfData, tfMirage && tfMirage.players.size ? tfMirage : null);
  const teams = tfTeams(s, A);
  const L = tfLive(s, A, teams);
  const mine = s.mine != null ? teams[s.mine] : null;
  const hot = Math.round((L.factor - 1) * 100);
  const teamOpts = (sel) => teams.map((t) => `<option value="${t.i}" ${t.i === sel ? "selected" : ""}>${esc(t.name)}</option>`).join("");
  const posChips = ["ALL", "QB", "RB", "WR", "TE", "PICK"].map((p) => `<button class="chip ${tfView.pos === p ? "active" : ""}" data-pos="${p}">${p === "ALL" ? "All" : p === "PICK" ? "Picks" : p}</button>`).join("");
  const q = tfView.q.toLowerCase();
  const rows = A.all.filter((a) => (tfView.sold || !L.sold.has(a.id)) && (tfView.pos === "ALL" || a.pos === tfView.pos) && (!q || a.name.toLowerCase().includes(q))).sort((a, b) => (tfView.sort === "edge" ? b.edge - a.edge : 0) || a.rank - b.rank).slice(0, 400);
  const saleOf = new Map(s.sales.map((x, k) => [x.id, { ...x, k }]));
  const row = (a) => {
    const sold = saleOf.get(a.id), live = L.live.get(a.id);
    const afford = mine && !sold && live != null ? (live <= mine.maxBid ? "" : ` class="down"`) : "";
    return `<tr class="${sold ? "muted" : ""}"><td class="num">${a.rank}</td><td class="name"${a.adp ? ` title="Mirage startup: pick ${a.adp} (${Math.ceil(a.adp / 12)}.${String(((a.adp - 1) % 12) + 1).padStart(2, "0")})"` : ""}>${esc(a.name)}${a.note ? ` <span class="muted">(${esc(a.note)})</span>` : ""}${a.adp ? ` <span class="muted small">M${a.adp}</span>` : ""}</td>
      <td><span class="pos pos-${a.pos}">${a.pos}</span></td><td class="muted">${esc(a.team)}</td><td class="num muted">${a.age ? Number(a.age).toFixed(0) : ""}</td>
      <td class="num">${fmt(a.value)}</td><td class="num" title="${esc(a.why || "")}">${a.ppg ? `${a.ppg.toFixed(1)}${a.ppg26 ? ` <span class="${a.ppg >= a.ppg26 + 0.5 ? "up" : a.ppg <= a.ppg26 - 0.5 ? "down" : "muted"}">${a.ppg >= a.ppg26 ? "↑" : "↓"}</span>` : ""}` : ""}</td><td class="num" title="${a.tier}">${tfMoney(a.base)}</td><td class="num muted">${tfMoney(a.fair)}</td>
      <td class="num ${a.edge >= 3 ? "up" : a.edge <= -3 ? "down" : "muted"}">${a.edge >= 0 ? "+" : "−"}${tfMoney(Math.abs(a.edge))}</td>
      <td class="num strong"${afford}>${sold ? `sold ${tfMoney(sold.price)}` : tfMoney(live)}</td>
      <td class="muted">${sold ? esc(tfTeamName(s, sold.team)) : ""}</td></tr>`;
  };
  const teamRow = (t) => `<tr class="${mine && t.i === mine.i ? "mine-row" : ""}">
      <td>${fromSleeper(t.i) ? `<b title="From Sleeper">${esc(t.name)}</b>` : `<input class="tf-name" data-i="${t.i}" value="${esc(s.names[t.i] || "")}" placeholder="Open spot ${t.i + 1}" style="width:130px" />`}</td>
      <td class="num strong">${tfMoney(t.left)}</td><td class="num">${t.open}</td><td class="num">${tfMoney(Math.max(0, t.maxBid))}</td>
      <td class="num">${t.players.length}</td><td class="num">${t.picks.length}</td>
      <td class="num ${t.firsts > TF.firstCap ? "down" : ""}">${t.firsts}${t.firsts > TF.firstCap ? " ⚠" : ""}</td></tr>`;
  const log = s.sales.map((x, k) => ({ ...x, k })).reverse().slice(0, 60).map((x) => {
    const a = A.byId.get(x.id); if (!a) return "";
    const d = x.price - a.base;
    return `<li><span><b>${esc(a.name)}</b> <span class="muted">${esc(tfTeamName(s, x.team))}</span></span>
      <span>${tfMoney(x.price)} <span class="${Math.abs(d) < 1 ? "muted" : d > 0 ? "down" : "up"}" title="Against the planned price of ${tfMoney(a.base)}">${d >= 0 ? "+" : "−"}${tfMoney(Math.abs(d))}</span>
      <button class="chip tf-undo" data-k="${x.k}" title="Remove this sale">×</button></span></li>`;
  }).join("");
  const official = tfOfficialMoves().map((m) => `<li><span>${m.fromI >= 0 ? esc(tfTeamName(s, m.fromI)) : esc(m.from)} → ${m.toI >= 0 ? esc(tfTeamName(s, m.toI)) : esc(m.to)} <span class="muted small">for ${esc(m.for)} · ${esc(m.date)}${m.fromI < 0 || m.toI < 0 ? " · counts once both have joined on Sleeper" : ""}</span></span><span>${tfMoney(m.amount)} <span class="muted small">league</span></span></li>`).join("");
  const moves = s.moves.map((m, k) => `<li><span>${esc(tfTeamName(s, m.from))} → ${esc(tfTeamName(s, m.to))}</span><span>${tfMoney(m.amount)} <button class="chip tf-unmove" data-k="${k}">×</button></span></li>`).join("");

  el.innerHTML = `
    <div class="lab-head"><div><p class="kicker">${TF.name} · 2027 startup</p><h2>Slow auction board</h2></div>
      <a class="chip" href="${TF.guide}" target="_blank" rel="noopener">Full auction guide ↗</a></div>
    <div class="pills"><span class="pill green">$${TF.budget} budget</span><span class="pill blue">3 on the block</span><span class="pill">24h clock</span>
      <span class="pill">${TF.regular} + ${TF.kickerSpots} kicker spots</span><span class="pill orange">${TF.picks} pick kickers (1.01-4.14)</span><span class="pill">Max ${TF.firstCap} firsts</span></div>
    <p class="muted">League Tycoon has no public data feed, so this board can't sync on its own. Log each sale below (or paste a batch) and every team's money, max bid and the live prices update. The log saves in this browser; use Copy log to share it or move it to another device.</p>

    <div class="stats">
      <div><label>Sold</label><b>${s.sales.length} / ${A.n}</b></div>
      <div><label>Money left</label><b>${tfMoney(L.cash)}</b></div>
      <div><label>Unsold prices vs plan</label><b class="${hot > 2 ? "down" : hot < -2 ? "up" : ""}">${s.sales.length ? (hot > 0 ? `${hot}% over` : hot < 0 ? `${-hot}% under` : "on plan") : "not started"}</b></div>
      ${mine ? `<div><label>Your max bid</label><b>${tfMoney(Math.max(0, mine.maxBid))}</b></div>` : ""}
    </div>

    ${tfWarRoom(s, A, teams, L)}
    ${tfRoomRead(s, A, teams, L)}
    ${tfDesk(s, A, teams, L)}
    ${tfPlanner(s, A, teams, L)}

    <h3>Log a sale</h3>
    <div class="toolbar">
      <input id="tf-asset" list="tf-asset-list" placeholder="Player or pick (e.g. 1.03)" style="min-width:220px" />
      <datalist id="tf-asset-list">${A.all.filter((a) => !L.sold.has(a.id)).slice(0, 600).map((a) => `<option value="${esc(a.name)}">${tfMoney(L.live.get(a.id) ?? a.base)}</option>`).join("")}</datalist>
      <select id="tf-team" aria-label="Winning team">${teamOpts(s.lastTeam ?? 0)}</select>
      <input id="tf-price" type="number" min="1" inputmode="numeric" placeholder="$" style="width:80px" />
      <button id="tf-add" class="chip active">Add sale</button>
      <span id="tf-msg" class="muted">${esc(tfView.msg)}</span>
    </div>
    <details${tfView.pasteMsg ? " open" : ""}><summary>Paste several sales</summary>
      <p class="muted">One per line: player or pick, team, price. Example: <code>Jahmyr Gibbs, Team 3, 104</code> or <code>1.01, Derek, 92</code>. Team names must match the names below.</p>
      <textarea id="tf-paste" rows="5" style="width:100%"></textarea>
      <div class="toolbar"><button id="tf-paste-go" class="chip">Add these</button><span id="tf-paste-msg" class="muted">${esc(tfView.pasteMsg)}</span></div>
    </details>
    <details${official ? " open" : ""}><summary>Auction dollars traded${TF_TRADES.length ? ` <span class="muted small">(${TF_TRADES.length} league deal${TF_TRADES.length === 1 ? "" : "s"})</span>` : ""}</summary>
      ${official ? `<p class="small muted" style="margin:4px 0">Agreed in the league, counted for everyone:</p><ul class="card">${official}</ul>` : ""}
      <div class="toolbar"><select id="tf-from">${teamOpts(0)}</select> sends <input id="tf-amt" type="number" min="1" style="width:70px" placeholder="$" /> to <select id="tf-to">${teamOpts(1)}</select>
        <button id="tf-move" class="chip">Add</button></div>
      ${moves ? `<ul class="card">${moves}</ul>` : ""}
    </details>

    <h3>Teams <span class="muted">${tfLeague.id ? `(${joined} of ${TF.teams} joined on Sleeper; names update as people join, type a name for open spots)` : "(name them as they appear on League Tycoon)"}</span></h3>
    <div class="toolbar"><label class="muted">Your team <select id="tf-mine"><option value="">None</option>${teamOpts(s.mine)}</select></label></div>
    <div class="table-wrap"><table><thead><tr><th>Team</th><th class="num">$ left</th><th class="num" title="Open roster spots, kicker spots included">Open</th><th class="num" title="Dollars left minus $1 for each other open spot">Max bid</th><th class="num">Players</th><th class="num">Picks</th><th class="num" title="First-round picks; the cap is ${TF.firstCap}">1sts</th></tr></thead>
      <tbody>${teams.map(teamRow).join("")}</tbody></table></div>

    ${log ? `<h3>Latest sales</h3><ul class="card">${log}</ul>` : ""}

    ${tfTrackerSection(s, A)}

    <h3>Price tiers</h3>
    <div class="stats">${TF_TIERS.map(([min, label], k) => {
      const hi = k ? TF_TIERS[k - 1][0] : Infinity, xs = A.all.filter((a) => a.rank <= A.n && a.base >= min && a.base < hi);
      const money = xs.reduce((t, a) => t + a.base, 0);
      return `<div><label>${label} ${k ? `$${Math.max(1, min)}-${hi - 1}` : `$${min}+`}</label><b>${xs.length} lots</b><br><span class="muted">${Math.round((100 * money) / (TF.teams * TF.budget))}% of the money</span></div>`;
    }).join("")}</div>
    <p class="muted">The Boneyard lesson: stars cost about what the curve says, the overpays came on young TEs and rookie RBs (bought at $40-$120, worth about 60% of that eight months later), and the bargains were prime-age QBs and WRs at $35-$70 and 2nd-4th round picks. ${A.all.filter((a) => a.rank <= A.n && a.base < 5).length} of the ${A.n} lots here should go for under $5, so keep $1 for every open spot and spend the rest on the top ${A.all.filter((a) => a.base >= 20).length} lots.</p>

    <h3>Price board</h3>
    <div class="toolbar"><div class="chips">${posChips}</div><div class="chips"><button class="chip ${tfView.sort === "plan" ? "active" : ""}" data-sort="plan">By price</button><button class="chip ${tfView.sort === "edge" ? "active" : ""}" data-sort="edge">Best edge</button></div>
      <input id="tf-q" type="search" placeholder="Search" value="${esc(tfView.q)}" />
      <label class="muted"><input id="tf-sold" type="checkbox" ${tfView.sold ? "checked" : ""}/> Show sold</label></div>
    <div class="table-wrap"><table id="tf-board"><thead><tr><th class="num">#</th><th>Asset</th><th>Pos</th><th>NFL</th><th class="num">Age</th><th class="num">Value</th><th class="num" title="Projected 2027 points per game in this league's scoring (tap a number for why)">2027 ppg</th>
      <th class="num" title="What the room is expected to pay">Plan $</th><th class="num" title="What it is worth in this league by our engine, on the same price curve">Fair $</th><th class="num" title="Fair $ minus Plan $: plus means a likely bargain">Edge</th><th class="num" title="Planned price rescaled to the money teams have left">Live $</th><th>Winner</th></tr></thead>
      <tbody>${rows.map(row).join("")}</tbody></table></div>
    <p class="muted">Value is the engine value for this league's scoring (superflex, TE 1.75 per catch, RB first-down bonus). Each 2027 pick kicker is valued at its slot; 1.01 is Jeremiah Smith.
      Plan $ is what the room is expected to pay: today's market value (sites average) blended with where the player went in Dynasty Mirage's startup (M = Mirage pick; 30% weight at 25 and under, 10% at 29+, since that startup still had 2026 to win), on the price curve The Boneyard's $500 and Dynasty Villains' $1,000 auctions showed (plus 20% of what each player and 35% of what each pick went for in Villains, moved to today's value; see Villains comps), rescaled to ${tfMoney(TF.teams * TF.budget)} over ${A.n} lots, with half of that room's position habits, the TE premium it paid and half the 14-team scarcity. Fair $ is 70% our engine value for this league's scoring and 30% projected 2027 points over a 14-team replacement, on the same curve. Edge is the gap.
      Live $ rescales what's left to the money still out there${mine ? `; red means it's over your max bid` : ""}. Use it as a guide to where the room is, not a promise of what a player will go for.</p>
    <div class="toolbar"><button id="tf-copy" class="chip">Copy log</button><button id="tf-import" class="chip">Import log</button><button id="tf-reset" class="chip">Clear log</button><span id="tf-io" class="muted"></span></div>
    <textarea id="tf-io-box" rows="3" style="width:100%" class="hidden" placeholder="Paste a copied log here, then press Import log again"></textarea>`;

  const redraw = () => safely("auction", renderAuction);
  const save = (fn) => { const x = tfLoad(); fn(x); tfSave(x); redraw(); };
  tfTrackerBind(s, A, redraw);
  el.querySelectorAll(".tf-name").forEach((inp) => inp.addEventListener("change", () => save((x) => { x.names[Number(inp.dataset.i)] = inp.value.trim(); })));
  $("#tf-mine").onchange = (e) => save((x) => { x.mine = e.target.value === "" ? null : Number(e.target.value); });
  $("#tf-add").onclick = () => {
    const a = tfMatch(A, $("#tf-asset").value), price = Math.round(Number($("#tf-price").value)), team = Number($("#tf-team").value);
    const msg = $("#tf-msg");
    if (!a) { msg.textContent = "Couldn't find that player or pick."; return; }
    if (L.sold.has(a.id)) { msg.textContent = `${a.name} is already logged as sold.`; return; }
    if (!(price >= 1)) { msg.textContent = "Enter the winning price."; return; }
    const t = teams[team];
    tfView.msg = `Logged ${a.name} to ${t.name} for ${tfMoney(price)}.`;
    if (price > t.maxBid) tfView.msg += ` That's over ${t.name}'s max bid (${tfMoney(Math.max(0, t.maxBid))}), so check it.`;
    if (a.kind === "pick" && a.round === 1 && t.firsts >= TF.firstCap) tfView.msg += ` ${t.name} already has ${TF.firstCap} firsts, so the cap voids this one.`;
    save((x) => { x.sales.push({ id: a.id, team, price, at: Date.now() }); x.lastTeam = team; });
  };
  $("#tf-paste-go").onclick = () => {
    const lines = $("#tf-paste").value.split("\n").map((l) => l.trim()).filter(Boolean);
    const byName = new Map(teams.map((t) => [t.name.toLowerCase(), t.i]));
    const bad = [];
    const x0 = tfLoad();
    ((x) => {
      const taken = new Set(x.sales.map((y) => y.id));
      lines.forEach((l) => {
        const parts = l.split(/[,\t]/).map((p) => p.trim());
        const price = Math.round(Number((parts.pop() || "").replace(/[$\s]/g, "")));
        const team = byName.get((parts.pop() || "").toLowerCase());
        const a = tfMatch(A, parts.join(","));
        if (!a || team == null || !(price >= 1) || taken.has(a.id)) { bad.push(l); return; }
        taken.add(a.id); x.sales.push({ id: a.id, team, price, at: Date.now() });
      });
    })(x0);
    tfSave(x0);
    tfView.pasteMsg = `Added ${lines.length - bad.length}.${bad.length ? ` Skipped ${bad.length}: ${bad.slice(0, 3).join(" | ")}${bad.length > 3 ? "…" : ""}` : ""}`;
    redraw();
  };
  $("#tf-move").onclick = () => {
    const amount = Math.round(Number($("#tf-amt").value)), from = Number($("#tf-from").value), to = Number($("#tf-to").value);
    if (amount >= 1 && from !== to) save((x) => { x.moves.push({ from, to, amount }); });
  };
  el.querySelectorAll(".tf-undo").forEach((b) => (b.onclick = () => save((x) => { x.sales.splice(Number(b.dataset.k), 1); })));
  el.querySelectorAll(".tf-unmove").forEach((b) => (b.onclick = () => save((x) => { x.moves.splice(Number(b.dataset.k), 1); })));
  el.querySelectorAll("[data-pos]").forEach((b) => (b.onclick = () => { tfView.pos = b.dataset.pos; redraw(); }));
  const tfIdOf = (txt) => tfMatch(A, txt);
  const tmsg = (t) => { const m = $("#tf-tmsg"); if (m) m.textContent = t; };
  if ($("#tf-tgo")) $("#tf-tgo").onclick = () => {
    const a = tfIdOf($("#tf-tq").value); if (!a) { tmsg("No player or pick by that name."); return; }
    if (L.sold.has(a.id)) { tmsg(`${a.name} is already sold.`); return; }
    const mx = Math.round(Number($("#tf-tm").value)) || Math.round(L.live.get(a.id) ?? a.base);
    save((x) => { x.targets = (x.targets || []).filter((t) => t.id !== a.id).concat([{ id: a.id, max: mx }]); x.avoid = (x.avoid || []).filter((id) => id !== a.id); });
  };
  if ($("#tf-xgo")) $("#tf-xgo").onclick = () => {
    const a = tfIdOf($("#tf-tq").value); if (!a) { tmsg("No player or pick by that name."); return; }
    save((x) => { x.avoid = [...new Set((x.avoid || []).concat(a.id))]; x.targets = (x.targets || []).filter((t) => t.id !== a.id); });
  };
  el.querySelectorAll(".tf-tadd").forEach((b) => (b.onclick = () => { const a = A.byId.get(b.dataset.id); if (a) save((x) => { x.targets = (x.targets || []).filter((t) => t.id !== a.id).concat([{ id: a.id, max: Math.round(L.live.get(a.id) ?? a.base) }]); }); }));
  el.querySelectorAll(".tf-tdel").forEach((b) => (b.onclick = () => save((x) => { x.targets = (x.targets || []).filter((t) => t.id !== b.dataset.id); })));
  el.querySelectorAll(".tf-xdel").forEach((b) => (b.onclick = () => save((x) => { x.avoid = (x.avoid || []).filter((id) => id !== b.dataset.id); })));
  el.querySelectorAll(".tf-tmax").forEach((inp) => inp.addEventListener("change", () => save((x) => { const t = (x.targets || []).find((y) => y.id === inp.dataset.id); if (t) t.max = Math.max(1, Math.round(Number(inp.value)) || 1); })));
  tfDeskBind(el, A, L, save, s);
  tfWarBind(A, save);
  el.querySelectorAll("[data-strat]").forEach((b) => (b.onclick = () => save((x) => { x.strategy = b.dataset.strat; })));
  el.querySelectorAll("[data-sort]").forEach((b) => (b.onclick = () => { tfView.sort = b.dataset.sort; redraw(); }));
  $("#tf-q").addEventListener("change", (e) => { tfView.q = e.target.value; redraw(); });
  $("#tf-sold").onchange = (e) => { tfView.sold = e.target.checked; redraw(); };
  $("#tf-copy").onclick = async () => {
    const text = JSON.stringify(tfLoad());
    try { await navigator.clipboard.writeText(text); $("#tf-io").textContent = "Copied. Paste it into Import log on another device."; }
    catch { const box = $("#tf-io-box"); box.classList.remove("hidden"); box.value = text; box.select(); $("#tf-io").textContent = "Copy the text in the box."; }
  };
  $("#tf-import").onclick = () => {
    const box = $("#tf-io-box");
    if (box.classList.contains("hidden") || !box.value.trim()) { box.classList.remove("hidden"); box.value = ""; box.focus(); $("#tf-io").textContent = "Paste a copied log, then press Import log again."; return; }
    try {
      const x = JSON.parse(box.value);
      if (!Array.isArray(x.sales)) throw new Error("no sales list");
      tfSave(Object.assign({ names: [], mine: null, sales: [], moves: [] }, x)); redraw();
    } catch (e) { $("#tf-io").textContent = `That isn't a copied log (${e.message}).`; }
  };
  $("#tf-reset").onclick = (e) => {
    const b = e.target;
    if (!b.dataset.armed) { b.dataset.armed = "1"; b.textContent = "Press again to clear every sale"; return; }
    save((x) => { x.sales = []; x.moves = []; });
  };
}
