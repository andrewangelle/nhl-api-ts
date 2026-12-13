---
'@nhl-api-ts/sdk': patch
---

## Updated types ##

  **Game Center**: Make `committedByPlayerId` optional in `PenaltyDetails` and `committedByPlayer` optional in `PenaltyEntry` (bench penalties such as an unsuccessful challenge have no committing player), and make `shotType` optional in `ShotOnGoalDetails`
