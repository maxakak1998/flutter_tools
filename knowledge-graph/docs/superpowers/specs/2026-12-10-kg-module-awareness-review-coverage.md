# Module awareness review: coverage and maintenance of the map (lens-coverage, opus, 2026-12-10)

Verdict: map upcoz lib/ as about 18 bounded-context modules with folder-level owns globs and O1/O2 on from day 1.
Caveat: today's architect-docs core gates (G5/D1/C2) reject an owns-only module.

## Evidence (upcoz tree)

- lib has 2317 .dart files (50 *.g/freezed). features: 48 folders, very uneven: race_detail 141,
  sport_betslip_vip 132, w360_preview 68 ... 9 features have 8 files or fewer, lib/features/docs has 0. Outside
  features: core 364 (34 service folders), commons 289, shared 334 (betting 65, w360_layout 56, betslip 49,
  racing 37 ...), generated 5, configs 2. test + patrol 1727 files. ios + android 40 tracked files.
- docs/feature-inventory.csv already groups features into about 11 product areas (Auth, Sports, Finance, Account,
  RG, Promotions, Racing ...). lib/shared/* is already sliced by the same contexts.
- In the last 90 days, race_detail, sport_betslip_vip, commons/widgets and mybet had the most file changes.

## Granularity

- Per feature (48+): too many folders and contract pairs, 9 near-empty modules, and race_detail + betslip still
  too big to reason about. No.
- Per layer: useless for ripple, since every change crosses data/domain/presentation, and `make arch` already
  enforces layers. No.
- Per bounded context: YES, about 18 for lib: Sports, Racing, Betslip + betting (feature + shared +
  betslip_store/pending_bet/odds_polling/share_bet services), MyBets, Wallet (deposit/withdraw/transactions),
  Auth + onboarding (login/otp/sign_up/forgot/verification/init), Responsible gambling (6 features + shared/rg),
  Account + settings, Promotions + games, Home + shell (main_app/home/w360_layout/w360_preview), App platform
  (popup/shorebird/geo/app_update), plus core split into API, Realtime sockets, Routing + DI/boot, Errors +
  logging, Analytics/marketing SDKs, and commons as UI kit. A context module owns several feature folders, e.g.
  `lib/features/login/**`.

## Keeping owns true

- The checker already has the gate: O1 (every owns glob matches; no file owned twice) + O2 (every included file
  owned by exactly one module), opt-in via arch-kit.yaml `ownership: {include, exclude}`. architect-gate and
  architect-gitflow already use it.
- Folder-level globs mean moves inside a feature never break the map. Only a new feature folder or a new
  core/services folder fails O2, which is exactly the "declare your module first" moment.
- Unowned on purpose = `exclude`: *.g.dart, *.freezed.dart, lib/generated/**, lib/app_export.dart and the 4
  app-wide barrels, main*.dart (composition). Test files: no owns; map them by mirrored path
  (test/**/features/X -> owner of lib/features/X). Native ios/android plus assets/translations: one "Native shell &
  packs" module, or excluded in slice 1.

## Who writes it

A script drafts it from folders + feature-inventory.csv areas, then module edges are aggregated from the gate's
existing import graph (graph_rules/cycles). The owner confirms the grouping (1-2 h). Generate module dependencies
from imports rather than hand-writing them.

## Effort (estimates)

- Owns-only map: script about 0.5 day, review about 0.5 day; O2 green at once.
- Full contracts: G5 requires sequence + state + flow + data diagrams per module, D1 at least 1 decision, C2
  two-sided steps. The KG's own 10 modules needed 1237 yaml lines and 14 commits. For 18 bigger upcoz modules:
  roughly 1.5-3 days each, so 5-10 weeks.

## First slice (1 week)

Owns + purpose + does/does_not for all about 18 modules, O1/O2 inside `make gate`, a generated module-dependency
list, and a KG hook that names the module of each edited file. Full contracts only for Betslip + betting and Racing
(most change, most importers: race_detail is imported from 11 files outside it, sport_betslip_vip from 15).

## Recommendation

Ship the map before the contracts: about 18 context modules, folder globs, O1/O2 gating, ripple taken from the real
import graph. Needs one decision first: a "map stage" in architect-docs (module.yaml-only modules checked by
C1/C6/O1/O2, with G5/D1/C2 waived while status=PROPOSED) or a separate map file. Not verified: whether PROPOSED
skips G5; it is listed as exempt only from O1.

## Risks

1. Core gates force full diagrams/contracts before any map is legal, so the effort stalls at week 2 and nothing
   ships.
2. The map drifts from reality at the edges: lib/shared, core/services and commons/widgets (700 changes in 90 days)
   are cross-cutting, so "one owner" is arguable there. Expect disputes and catch-all modules unless the owner rules
   on them once.
