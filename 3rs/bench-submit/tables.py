#!/usr/bin/env python3
# prints the markdown tables of 3rs/reports/submit-spike.md from results/timing-<tag>.json
import json, sys
d = json.load(open(sys.argv[1]))
modes = d['plan']['modes'] + ['replay']
S = d['scenes']
f = lambda x: f'{x:.2f}'
print('### render() ms, median (paired ratio to stock)\n')
print('| scene | ' + ' | '.join(modes) + ' |'); print('|---|' + '---|' * len(modes))
for s, r in S.items():
    print(f'| {s} | ' + ' | '.join(f(r['modes'][m]['render']['med']) + (f" ({r['paired'][m]['render']:.2f})" if m != 'stock' else '') for m in modes) + ' |')
print('\n### submit loop ms (time inside renderObjects), median (paired ratio to stock)\n')
print('| scene | ' + ' | '.join(modes) + ' |'); print('|---|' + '---|' * len(modes))
for s, r in S.items():
    print(f'| {s} | ' + ' | '.join(f(r['modes'][m]['submit']['med']) + (f" ({r['paired'][m]['submit']:.2f})" if m != 'stock' else '') for m in modes) + ' |')
print('\n### submit loop ms, 10th percentile (least-disturbed frames)\n')
print('| scene | ' + ' | '.join(modes) + ' |'); print('|---|' + '---|' * len(modes))
for s, r in S.items():
    print(f'| {s} | ' + ' | '.join(f(r['modes'][m]['submit']['p10']) for m in modes) + ' |')
print('\n### cmd path breakdown, ms median, and distance to the ceiling\n')
print('| scene | draws | fast / stock cmds | JS pack | Rust build | JS replay (incl. GL) | cmd total | ceiling (pure replay) | cmd - ceiling | ns/draw pack | ns/draw build |'); print('|---|' + '---|' * 10)
for s, r in S.items():
    c = r['modes']['cmd']; x = r['modes']['replay']; k = r['counters']['cmd']; n = k['fast'] + k['stock']
    print(f"| {s} | {n} | {k['fast']} / {k['stock']} | {f(c['pack']['med'])} | {f(c['build']['med'])} | {f(c['replay']['med'])} | {f(c['submit']['med'])} | {f(x['submit']['med'])} | {f(c['submit']['med'] - x['submit']['med'])} | {1e6 * c['pack']['med'] / n:.0f} | {1e6 * c['build']['med'] / n:.0f} |")
print('\n### how much of the stock submit loop is winnable, and how much each path wins (paired ratios)\n')
print('| scene | winnable (1 - ceiling/stock) | ' + ' | '.join(m + ' wins' for m in modes if m not in ('stock', 'replay')) + ' | cmd share of winnable |'); print('|---|' + '---|' * (len(modes)))
for s, r in S.items():
    w = 1 - r['paired']['replay']['submit']
    print(f"| {s} | {100 * w:.0f}% | " + ' | '.join(f"{100 * (1 - r['paired'][m]['submit']):.0f}%" for m in modes if m not in ('stock', 'replay')) + f" | {100 * (1 - r['paired']['cmd']['submit']) / w:.0f}% |")
print('\n### control: stock and cmd before the GL prototype was patched for recording (render ms median)\n')
print('| scene | stock pre | stock main | cmd pre | cmd main |'); print('|---|---|---|---|---|')
for s, r in S.items():
    print(f"| {s} | {f(r['pre']['stock']['render']['med'])} | {f(r['modes']['stock']['render']['med'])} | {f(r['pre']['cmd']['render']['med'])} | {f(r['modes']['cmd']['render']['med'])} |")
print('\nrecorded stream:', {s: r['recInfo'] for s, r in S.items()})
print(d['date'], d['chrome'], list(S.values())[0]['info']['glRenderer'])
