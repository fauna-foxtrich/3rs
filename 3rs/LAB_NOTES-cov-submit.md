# LAB_NOTES cov-submit (maintainer: gate coverage step, mv test recorder, trace FAST check)

07:12 baseline coverage run on 011d89e (organ-base 288307d)
07:14 coverage step added (submit 85.1% = 5150/905; mutants A always-decline -> 0% FAIL, B decline transparent -> 63.8% FAIL); mv page recorder slice fix; building sync bundle
07:26 mv page fix: run.mjs 14/14 IDENTICAL; old page's catches of early/no-new-run were spurious (unmutated DIFFERENT under old page). Added --on-off submit for organ/mv's main-pass mutants; fixed S4 mvSync mutant pattern (S5 item 8 changed mvSync). Running sanity + full mutate
07:27 trace FAST probe: share over 6 frames (frame 1 always stock): static/moving/hierarchy .83, multi .69, culled .81, transparent .49, churn .82, mixed .01, unique 0, lensflare .81, reflector .89, hooks .74
07:29 mv mutate: 18/19 caught (only the known upload-callbacks miss since S3). trace mutants: nm upload dropped 17/25 (8 scenes), mv slice +1 13/25 (11 of 12 scenes; only unique, which declines). No trace scene added.
07:35 gate --quick on dcfe355 PASS (submit 85%, no ref count vs dcc5e35). Report written.
