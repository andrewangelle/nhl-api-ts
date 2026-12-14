---
'@nhl-api-ts/sdk': patch
---
Updated types:

**Game center**: 

The play-by-play types now include more values the API sends: 
- `situationCode` `'1441'` on `GiveawayPlay`
- the penalty `descKey` `'delaying-game-unsuccessful-challenge'` on `PenaltyDetails` and `PenaltyEntry`
- the stoppage `reason` `'net-dislodged-defensive-skater'` and the `secondaryReason` `'chlg-hm-goal-interference'` on `StoppageDetails`.
