#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""wordwatch.py — 找出「通用中文里罕见、本仓库里高频」的词。

它不读任何禁词表。做法是反过来的：只认两类词——通用常用词，和一份明确批准的技术词。
其余任何反复出现的字串都成为候选，由 CI 报出来。新黑话用出来就会红，不需要有人先发现它。

候选判定（纯标准库，不需要分词器）：
  1. 内聚度：两个字串在一起的次数，远高于两个字各自出现次数的随机期望。
  2. 边界熵：左边和右边都能自由接别的字，说明它是一个独立的词，不是长词的一部分。
  3. 频次对比：在通用词表里罕见 / 不存在，但在本仓库里反复出现。

用法：
    python tools/wordwatch.py skills/*/SKILL.md
    python tools/wordwatch.py --ref v0.5.9 skills/omd-*/SKILL.md   # 扫历史版本
    python tools/wordwatch.py --json skills/*/SKILL.md
    python tools/wordwatch.py - < 一段文本.md

退出码：0 = 没有超阈值候选；1 = 有候选需要处理（换说法或加进许可表）。
"""

import argparse
import json
import math
import os
import re
import subprocess
import sys
from collections import Counter, defaultdict

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, 'data')
CN_RUN = re.compile(r'[\u4e00-\u9fff]+')
STOP_CHARS = set('的了是在和与就都也还把被从对以为这那你我他她它们个不没很更最一每同逐各又再才给出来去上下中种项条份次些多少几两三四五六七八九十百千万先完有必')

# 阈值：调过的默认值，--strict 收紧
DEFAULTS = {
    'min_count': 3,        # 出现至少 3 次才算候选
    'min_cohesion': 40.0,  # 内聚度下限
    'min_entropy': 0.3,    # 左右边界熵下限（自然对数）
    'rare_rank': 5000,     # 通用语料里排到 5000 名之后，就算罕见
    'top': 40,
}


def load_ranks(path):
    """读「词<TAB>排名」；没有排名的行当作罕见词处理。"""
    ranks = {}
    if not os.path.exists(path):
        return ranks
    with open(path, encoding='utf-8') as handle:
        for line in handle:
            line = line.strip()
            if not line or line.startswith('#'):
                continue
            parts = line.split('\t')
            ranks[parts[0]] = int(parts[1]) if len(parts) > 1 and parts[1].isdigit() else 10 ** 9
    return ranks


def read_inputs(paths, ref):
    texts = []
    for path in paths:
        if ref:
            out = subprocess.run(['git', 'show', f'{ref}:{path}'],
                                 capture_output=True, text=True)
            if out.returncode == 0:
                texts.append(out.stdout)
        elif path == '-':
            texts.append(sys.stdin.read())
        elif os.path.exists(path):
            with open(path, encoding='utf-8') as handle:
                texts.append(handle.read())
    return texts


def strip_frontmatter(text):
    return re.sub(r'^---\n[\s\S]*?\n---\n', '', text)


def build_corpus(texts):
    """把正文切成汉字串，同时保留跨行统计。"""
    runs = []
    for text in texts:
        for run in CN_RUN.findall(strip_frontmatter(text)):
            runs.append(run)
    return runs


def analyze(runs, min_count):
    """统计 1~4 字组合，算内聚度与边界熵。"""
    grams = Counter()
    left = defaultdict(Counter)
    right = defaultdict(Counter)
    for run in runs:
        for size in (1, 2, 3, 4):
            for i in range(len(run) - size + 1):
                gram = run[i:i + size]
                grams[gram] += 1
                if size >= 2:
                    # 句子边界也算一种上下文：一个词常出现在句末，不代表它不能独立成词。
                    left[gram][run[i - 1] if i > 0 else '|'] += 1
                    right[gram][run[i + size] if i + size < len(run) else '|'] += 1
    return grams, left, right


def entropy(counter):
    total = sum(counter.values())
    if not total:
        return 0.0
    return -sum((c / total) * math.log(c / total) for c in counter.values())


def cohesion_of(gram, grams):
    """最小切分点的粘连强度：实际频次 / 两侧各自频次的随机期望乘积。"""
    if len(gram) == 1:
        return 0.0
    total = sum(grams.values())
    worst = float('inf')
    for cut in range(1, len(gram)):
        head, tail = gram[:cut], gram[cut:]
        expected = (grams[head] * grams[tail]) / total
        if expected <= 0:
            continue
        worst = min(worst, grams[gram] / expected)
    return 0.0 if worst == float('inf') else worst


def candidates(runs, ranks, allow, opts):
    grams, left, right = analyze(runs, opts['min_count'])
    found = []
    for gram, count in grams.items():
        if len(gram) < 2 or len(gram) > 4 or count < opts['min_count']:
            continue
        if gram in allow:
            continue
        # 通用语料里排得靠前的，是常用词，放行
        if ranks.get(gram, 10 ** 9) <= opts['rare_rank']:
            continue
        # 含虚词字的基本是短语，不是词（「给一个」「出来的」这类）
        if any(ch in STOP_CHARS for ch in gram):
            continue
        coh = cohesion_of(gram, grams)
        if coh < opts['min_cohesion']:
            continue
        ent = min(entropy(left[gram]), entropy(right[gram]))
        if ent < opts['min_entropy']:
            continue
        found.append({
            'word': gram,
            'count': count,
            'cohesion': round(coh, 1),
            'entropy': round(ent, 2),
            'score': round(count * math.log(coh + 1), 1),
        })
    found.sort(key=lambda item: -item['score'])
    return found


def main():
    try:
        sys.stdout.reconfigure(encoding='utf-8')
    except Exception:
        pass

    parser = argparse.ArgumentParser()
    parser.add_argument('paths', nargs='+', help='要扫的文件；- 表示标准输入')
    parser.add_argument('--ref', help='从 git 历史读文件，例如 v0.5.9')
    parser.add_argument('--json', action='store_true')
    parser.add_argument('--strict', action='store_true',
                        help='收紧阈值：出现 2 次即算候选')
    parser.add_argument('--top', type=int, default=DEFAULTS['top'])
    parser.add_argument('--quiet', action='store_true', help='只输出 PASS/FAIL')
    parser.add_argument('--write-baseline', action='store_true',
                        help='把当前候选写成基线（人工确认过当前版本是干净的再用）')
    parser.add_argument('--check', action='store_true',
                        help='只报「比基线新增」的词；这一步不需要人读全表')
    args = parser.parse_args()

    ranks = load_ranks(os.path.join(DATA, 'common_words.txt'))
    allow = {line.strip() for line in
             open(os.path.join(DATA, 'allowlist.txt'), encoding='utf-8')
             if line.strip() and not line.startswith('#')} \
        if os.path.exists(os.path.join(DATA, 'allowlist.txt')) else set()
    opts = dict(DEFAULTS)
    if args.strict:
        opts['min_count'] = 2

    texts = read_inputs(args.paths, args.ref)
    if not texts:
        print('wordwatch: 没有读到任何文本', file=sys.stderr)
        return 1

    runs = build_corpus(texts)
    found = candidates(runs, ranks, allow, opts)
    baseline_path = os.path.join(DATA, 'vocab_baseline.txt')
    baseline = {line.strip() for line in open(baseline_path, encoding='utf-8')
                if line.strip()} if os.path.exists(baseline_path) else set()

    if args.write_baseline:
        words = sorted({item['word'] for item in found})
        with open(baseline_path, 'w', encoding='utf-8') as handle:
            handle.write('# 由 tools/wordwatch.py --write-baseline 生成：当前版本里已确认可接受的罕见词。\n')
            handle.write('# 新增词必须先进这份基线（commit 里可见），或者换成日常说法。\n')
            handle.write('\n'.join(words) + '\n')
        print(f'基线已写入 {baseline_path}（{len(words)} 个词）')
        return 0

    if args.check:
        current = {item['word'] for item in found}
        fresh = sorted(current - baseline)
        if args.json:
            print(json.dumps({'new': fresh, 'passed': not fresh}, ensure_ascii=False, indent=2))
        elif args.quiet:
            print('PASS' if not fresh else 'FAIL')
        else:
            print(f'== wordwatch --check: 新增 {len(fresh)} 个 ==')
            for word in fresh:
                print(f'  {word}')
        return 0 if not fresh else 1

    shown = found[:args.top]
    failed = bool(found)

    if args.json:
        print(json.dumps({
            'files': args.paths, 'ref': args.ref,
            'candidates': shown, 'total': len(found), 'passed': not failed,
        }, ensure_ascii=False, indent=2))
    elif args.quiet:
        print('PASS' if not failed else 'FAIL')
    else:
        print(f'== wordwatch: {len(texts)} 个文件，候选 {len(found)} 个 ==')
        for item in shown:
            print(f"  {item['word']:<6} ×{item['count']:<4} "
                  f"内聚 {item['cohesion']:>6} 边界 {item['entropy']:>5}")
        if found:
            print('\n处理方式：换日常说法，或写进 tools/data/allowlist.txt 并注明理由。')
    return 0 if not failed else 1


if __name__ == '__main__':
    sys.exit(main())
