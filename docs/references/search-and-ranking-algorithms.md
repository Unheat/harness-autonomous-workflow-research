# Search & Ranking Algorithms — From Regex to HNSW

**Status**: Living reference — the retrieval toolbox, with the math each method actually runs.
**Last verified**: 2026-12-03 (formulas checked against Lucene's BM25 implementation, Faiss/Faiss-wiki, and the
[Anthropic tool-search docs](https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool)).
**Scope**: How each retrieval family turns a query into a ranked list, what it costs, when it fails, and where this
repository already uses it. Beginner-first: every formula is followed by "what each symbol is doing".
**Map**: [`assets/search-algorithms-mindmap.svg`](assets/search-algorithms-mindmap.svg) (open the file to zoom).

---

## 0. The one idea that makes all of this simple

Every retrieval system is the same funnel. The families differ only in **which stage they own**.

```
   query
     │
     ▼
 [1] CANDIDATE GENERATION ── cheap, returns 100s, optimises RECALL (did the right thing survive?)
     │                        regex · inverted index · BM25 · embeddings · ANN
     ▼
 [2] SCORING ─────────────── precise, reorders the candidates, optimises PRECISION
     │                        BM25 weights · cosine · learned ranker
     ▼
 [3] FUSION (optional) ───── merge several lists from [1]+[2]
     │                        RRF · weighted min-max
     ▼
 [4] RERANK (optional) ───── expensive, top-50 only
     │                        cross-encoder · LLM listwise
     ▼
 [5] ABSTAIN / PRESENT ───── "no match" is a valid answer
```

Three rules follow from the funnel, and they explain 90% of real bugs:

1. **A later stage can only reorder what an earlier stage kept.** Missing result = generation bug, not ranking bug.
2. **Cost is multiplicative down the funnel.** You can afford a 300 ms cross-encoder on 50 docs, never on 50,000.
3. **Every stage needs its own evaluation.** Recall@k for [1], nDCG for [2], p95 latency for the whole thing.

---

## 1. The map

```
Search & Ranking
├── A. Exact & pattern ────── substring/glob · regex · Levenshtein · trigram
├── B. Lexical scoring ────── boolean · inverted index · TF-IDF · BM25 · BM25F · BM25+ · SPLADE
├── C. Vector / semantic ──── embedding · cosine/dot/L2 · normalisation · query instruction
├── D. ANN index ──────────── flat · LSH · IVF · PQ · HNSW · FAISS/ScaNN/Qdrant
├── E. Fusion & rerank ────── weighted · RRF · cross-encoder · LLM · MMR · confidence
└── F. Structure & meta ───── filters · suffix array/FM-index · graph · expansion/HyDE · eval
```

The two axes that actually matter when choosing: **does the query share vocabulary with the document?** (if yes,
lexical wins) and **how many documents?** (below ~10⁵, exact scan beats every ANN index).

---

## A. Exact & pattern matching

The oldest family. No model, no training, fully explainable, and the only one that is *exact by construction*.

### A1. Substring / glob

```
match(s, p) : true if p occurs in s
cost        : O(n·m) naive, O(n+m) with KMP; ~1 GB/s with SIMD (memchr, ripgrep)
```

`*` and `?` globs compile to the same automaton as regex, just with two operators. This is what `rg`, `grep -F`,
and every "find in files" box does. Use it when the user typed a literal string.

### A2. Regular expressions

A regex is a **finite automaton**. `a(b|c)*d` describes a *language* (a set of strings), and matching asks: is the
input in that language?

```
NFA simulation (Thompson / RE2 / ripgrep)
  states S, input length n        → O(n · |S|) time, O(|S|) space, NEVER backtracks

Backtracking engine (Perl, Python re, JS RegExp)
  worst case exponential, O(2ⁿ)   → "catastrophic backtracking" / ReDoS
  e.g. ^(a+)+$ against "aaaaaaaaaaaaaaaaaaaaaaaaX"
```

**Rule for this repo and for tool inputs**: bounded, anchored patterns on a linear-time engine. If a pattern comes
from a user or a model, cap its length and prefer RE2-style semantics (no backreferences, no lookaround). A regex
that can take exponential time is a denial-of-service vector, not a feature.

### A3. Edit distance (Levenshtein)

The minimum number of single-character insertions, deletions and substitutions to turn `a` into `b`.

```
D[0][j] = j ,  D[i][0] = i
D[i][j] = min( D[i-1][j]   + 1,          # delete
               D[i][j-1]   + 1,          # insert
               D[i-1][j-1] + (a[i]≠b[j]) # substitute: 0 if equal, else 1 )
answer  = D[n][m]        time O(n·m), space O(min(n,m)) with two rows
```

What each line is doing: every cell asks "what is the cheapest way to explain the first `i` characters of `a` using
the first `j` of `b`" — the three options are the three edits. Variants: Damerau (transpositions),
Jaro-Winkler (prefix-weighted, good for names), and **bounded** distance (stop at k, O(n·k) with a band).

Use it for `toll_search` when the user typed `tool_search`, i.e. short strings where one typo is likely.

### A4. Trigram / fuzzy set similarity

Chop both strings into 3-character shingles and compare the **sets**:

```
T(s)     = { s[i..i+3] } for i in 0..len(s)-3
Jaccard  = |T(a) ∩ T(b)| / |T(a) ∪ T(b)|          ∈ [0, 1]
```

Cheap, index-friendly (a trigram index is just an inverted index over 3-grams), and it degrades gracefully: two
strings sharing many trigrams are *probably* the same word. Postgres `pg_trgm` and SQLite FTS5 use exactly this.

---

## B. Lexical scoring

Queries and documents share vocabulary; we score by *which words* and *how often*.

### B1. Boolean retrieval

Documents are sets of posting lists; a query is set algebra.

```
"a AND b"  →  P(a) ∩ P(b)
"a OR  b"  →  P(a) ∪ P(b)
"a AND NOT b" → P(a) \ P(b)

cost: O( |P(a)| + |P(b)| ) with galloping/skip pointers on sorted id lists
```

Binary relevance: a document either matches or does not. No ranking — which is why real engines layer a scorer
(BM25) on top of the boolean candidate set.

### B2. Inverted index

The data structure everything else assumes.

```
index:   term →  [ (docId, positions…) ]      sorted by docId
query:   "vector index"  →  P("vector") ∩ P("index")  →  candidate ids  →  score each
cost:    O(k) lookups + O(Σ|P(t)|) postings to score; sublinear in N because most terms are rare
```

Compression matters at scale: delta-encoded ids + variable-byte or PForDelta, and the *skip list* that lets an
intersection jump past long runs. Modern engines (Lucene, Tantivy, Quickwit) add **Block-Max WAND**, which skips a
block of postings when its maximum possible score cannot beat the current top-k — that is why BM25 over 10⁷ docs
still answers in milliseconds.

### B3. TF-IDF — the bridge to BM25

```
tf(t,d)  = count of t in d        (often log1p(count) to damp repeats)
idf(t)   = log( N / df(t) )       rarity: a term in every doc is worthless
score(q,d) = Σ_{t ∈ q} tf(t,d) · idf(t)

optional: cosine-normalise the document vector so long docs do not automatically win
```

Two ideas, still correct today: **term frequency** (a doc mentioning "vector" 5× is about vectors) and **inverse
document frequency** (a term appearing in every doc tells you nothing).

### B4. BM25 — the workhorse

BM25 fixes TF-IDF's two lies: that 10 occurrences are twice as good as 5, and that a 2× longer document deserves
2× the score.

```
score(q,d) = Σ_{t ∈ q}  IDF(t) · ────────────────────────────────
                                    f(t,d) · (k₁ + 1)
                         ─────────────────────────────────────────────
                         f(t,d) + k₁ · ( 1 − b + b · |d| / avgdl )

IDF(t) = ln( 1 + (N − df(t) + 0.5) / (df(t) + 0.5) )      (Lucene's non-negative variant)
k₁ ≈ 1.2 … 2.0        b ≈ 0.75
```

What each symbol does:

| Symbol | Role | Extreme values |
|---|---|---|
| `f(t,d)` | raw term frequency | — |
| `k₁` | **saturation**: how fast repeats stop helping | `k₁→0` ≈ binary (present/absent); `k₁→∞` ≈ linear TF |
| `b` | **length normalisation** | `b=0` no normalisation (favours long docs); `b=1` full |
| `\|d\|/avgdl` | relative document length | a 2× average doc is penalised |
| `IDF(t)` | rarity weight | a term in all docs → ≈ 0 |

Why the shape works: as `f` grows the fraction approaches `k₁+1` (a ceiling), and a long document needs more
occurrences to reach the same fraction. That is the whole model — **rarity × damped frequency × length fairness**.

### B5. BM25F — BM25 over fields

Docs are not flat: a tool has a name, a one-line description, and argument names. Weight them separately, then sum
the *weighted* frequencies before saturating:

```
f̃(t,d) = Σ_f  w_f · f(t,d,f) / ( 1 − b_f + b_f · |d_f| / avg|d_f| )

score  = Σ_t  IDF(t) · f̃(t,d) · (k₁ + 1) / ( f̃(t,d) + k₁ )
```

A name hit can be worth 8× a description hit (`w_name=8, w_desc=1`) — which is exactly how a tool search should
behave: `tool_unload` mentioned in a name outranks the same words buried in prose.

### B6. BM25+ / BM25L / delta

BM25 under-scores very long documents that legitimately contain the term once. `BM25+` adds a floor:

```
score = Σ_t IDF(t) · [ δ + (f·(k₁+1)) / (f + k₁·(1 − b + b·|d|/avgdl)) ]     δ ≈ 1.0
```

Small change, real effect on heterogeneous corpora (a 50-line tool doc next to a 3-line one).

### B7. Learned sparse (SPLADE, uniCOIL, DeepImpact)

Keep the inverted index, but let a small transformer decide the term weights — including terms that are **not** in
the document (expansion):

```
w(t,d) = max over token positions i of  log(1 + ReLU( W_t · h_i ))
score  = Σ_t w(t,d) · w(t,q)          still dot-product-shaped, still an inverted index
```

You get paraphrase recall with lexical infrastructure (explainable, filterable, no ANN needed). Cost: a forward pass
at index time, and postings lists that are 3–10× longer.

---

## C. Vector / semantic retrieval

Queries and documents need **not** share words. Both become points in space; closeness = similarity of meaning.

### C1. What an embedding actually is (the "parameter vector" question)

An embedding model is a function with fixed output width:

```
E : text → ℝⁿ            n ∈ {384, 768, 1024, 1536, 3072}
E("restart the database") = [0.021, -0.118, …, 0.044]      n numbers
```

Those n numbers *are* the "parameter vector" people mean — not model weights, but the model's **output vector** for
one text. Each dimension has no name; the geometry does the work. Trained so that texts used in similar contexts land
close together, which is why `"kill the server"` and `"terminate the process"` end up neighbours even with zero
shared words.

Storage: `float32` = 4 bytes per dimension → a 768-d vector is 3 KB; 10,000 tools ≈ 30 MB. `int8` quantisation
cuts that 4× with ~1% recall loss.

### C2. The three similarity measures

```
cosine   cos(q,d) = (q · d) / (‖q‖ · ‖d‖)          ∈ [−1, 1], scale-free
dot      q · d                                      rewards magnitude → good when norm carries signal
L2       ‖q − d‖₂ = √( Σ (qᵢ − dᵢ)² )               distance, not similarity
```

If vectors are **unit-normalised** (‖v‖ = 1), all three rank identically:

```
‖q − d‖² = ‖q‖² + ‖d‖² − 2 q·d = 2 − 2 q·d
```

So "cosine vs L2" is usually a *storage* choice, not a quality choice. Normalise once at write time and use dot
product everywhere.

### C3. Bi-encoder and the query instruction

The retriever is a **bi-encoder**: query and document are encoded independently, so document vectors can be
precomputed once.

```
cost(online)  = 1 query encode + N comparisons
cost(offline) = N document encodes   (done once, cached)
```

Independence is the whole trick — and the whole weakness. Because q never sees d, models are trained with an
asymmetric prompt: the query gets a task prefix, the document does not.

```
query:  "Instruct: Given a tool-search query, retrieve tools\nQuery: unload a schema"
doc:    "tool_unload — removes discovered schemas"
```

Forgetting the instruction (or using the wrong one) is the single most common cause of "the embedding model is
bad" — it usually isn't; the prompt is.

### C4. When dense loses to BM25

Rare exact tokens — `mcp__github__create_issue`, `str_replace_editor`, error codes — get shredded by subword
tokenisation and land in a generic region of the space. Dense models are also weak on negation and on numbers.
That is why production systems are **hybrid** rather than dense-only, and why exact-identifier lookups bypass
embeddings entirely.

---

## D. Approximate nearest neighbour (ANN)

Brute force is exact but linear. ANN trades a little recall for a lot of speed. **All of these are index
structures around the same vectors — none of them is a retrieval model.**

### D1. Flat / brute force

```
score all N:  O(N · d)          recall = 100% by definition
5,000 × 768 = 3.8M multiply-adds ≈ 1–5 ms in JS, < 1 ms with SIMD / float32
```

Below ~10⁴–10⁵ vectors this **wins**: no build time, no staleness, no recall knob, deterministic. Adding an ANN
index here is pure complexity.

### D2. LSH — locality-sensitive hashing

Hash with a function where *similar inputs collide more often*:

```
h(x) = sign(r · x)                    r ~ N(0, I)      random hyperplane
Pr[ h(x) = h(y) ] = 1 − θ(x,y)/π      θ = angle between x and y

L tables × k bits  →  candidates = union of buckets, then exact rescoring
```

Elegant, theoretically clean, and mostly historical — it needs many tables to reach high recall, so HNSW/IVF
displaced it in practice.

### D3. IVF — inverted file (coarse quantisation)

```
build : k-means N vectors into nlist cells  →  centroid per cell        O(N · nlist · d) (or Lloyd iterations)
query : rank centroids, scan only the nprobe nearest cells
cost  : ≈ (nprobe / nlist) · N · d          nprobe=1..nlist trades recall for speed
```

Think of it as a spatial inverted index: "only look in the neighbourhoods that could contain the answer". Needs
training data and a rebuild when the distribution drifts.

### D4. PQ — product quantisation (compression, not search)

```
split d dims into m subspaces of d/m dims
k-means each subspace into 256 centroids  →  1 byte per subspace
768-d float32 (3,072 B)  →  m=96 codes (96 B)      32× smaller

distance via ADC (asymmetric distance computation):
  precompute a 256-entry table per subspace for this query, then sum m lookups  →  O(m) per candidate
```

Always pair with exact rescoring ("refine") on the survivors — compressed distances are for *pruning*, not for
final ranking. IVF-PQ is the classic billion-scale recipe.

### D5. HNSW — hierarchical navigable small world

```
layers: L2 (sparse) → L1 → L0 (every vector)
build : insert each vector, greedily link to M nearest neighbours per layer   O(N log N)
query : descend from the top layer greedily, then beam-search L0 with width efSearch
recall knob: efSearch (↑ recall, ↑ latency)      M ≈ 16–64, efConstruction ≈ 100–500
memory: ~M · 2 · 4 bytes per node per layer      ≈ +50–100% over raw vectors
```

The default choice for low-latency semantic search at 10⁵–10⁹ vectors. Its cost is memory and a graph that must be
repaired on delete (usually tombstoned and rebuilt).

### D6. FAISS, ScaNN, Qdrant, hnswlib — libraries, not algorithms

| Name | What it is | Notes |
|---|---|---|
| **Faiss** (Meta) | C++/Python library of ANN indexes: `Flat`, `IVF-*`, `PQ`, `HNSW`, GPU variants | a toolbox; "we use FAISS" says nothing about quality |
| **ScaNN** (Google) | anisotropic vector quantisation | tuned for high recall at speed on TPU/GPU lineage |
| **hnswlib** | minimal HNSW | the reference implementation, easy bindings |
| **Annoy** (Spotify) | random-projection trees | read-only, memory-mapped, simple |
| **Qdrant / Milvus / Weaviate / pgvector** | databases/services wrapping these indexes + filters + persistence | the operational layer |

FAISS adds a *native* dependency (per-platform binaries, ABI matching) and a persisted index that can go stale.
Both are real costs — which is why small catalogs do not use it.

---

## E. Fusion and reranking

### E1. Weighted score fusion

```
norm(x) = (x − min) / (max − min)                   or  z-score, or rank-based
final   = w · norm(bm25) + (1 − w) · norm(cosine)   w ≈ 0.3 … 0.6
```

Problem: BM25 is unbounded, cosine is [−1,1], and a single outlier rescales everyone. Min-max over the candidate
set is fine; min-max over the whole corpus is not (it changes as the corpus grows).

### E2. RRF — reciprocal rank fusion

```
RRF(d) = Σ_r  1 / ( k + rank_r(d) )        k = 60 (the original paper's value)
```

Uses **ranks only**, so nothing needs normalising and incomparable scorers can be merged. Ranks 1, 2, 3 contribute
1/61, 1/62, 1/63 — the differences shrink fast, so a list's *presence* matters more than its exact order. It is the
default choice for hybrid search precisely because it cannot be misconfigured.

### E3. Cross-encoder rerank

```
score = f_θ( q ⊕ d )        one transformer forward pass per (q, d) pair
cost  = N_pairs model passes  →  only ever applied to top-50
```

Because q and d attend to each other, it catches what the bi-encoder structurally cannot (negation, exact phrase
constraints, "which of these two is more specific"). Typical gain: +10–30 points nDCG@10 over a bi-encoder. It is a
**second stage** — it cannot find anything.

### E4. LLM listwise rerank

```
prompt: "order these 20 candidates by relevance to: <q>"  →  permutation
```

Highest quality, highest cost, non-deterministic, sensitive to ordering inside the prompt. Use on the top 10–20 for
high-value queries only, and always with a deterministic fallback.

### E5. MMR — maximal marginal relevance (diversity)

```
pick argmax_{d ∉ S}  [ λ · sim(q,d) − (1 − λ) · max_{s ∈ S} sim(d,s) ]        λ ∈ [0,1]
```

Fixes "10 near-identical results". λ=1 is pure relevance, λ=0 is pure novelty. For tool search, MMR is what stops
five near-duplicate `grep`-like tools from eating the whole shortlist.

### E6. Confidence and abstention

```
if top.score < τ_abs            → "no match"
if top.score − second.score < τ_margin  → "ambiguous, ask the user"
```

A retriever that always returns something is worse than one that admits uncertainty — the model will call the
wrong tool with total confidence. Abstention is a *feature*, and it needs its own threshold calibrated on real
queries (see §11).

---

## F. Structure, metadata, and the meta-layer

### F1. Filters and field indexes

```
pre-filter   : restrict the corpus, then search        recall-safe, needs index support (Qdrant/pgvector/BM25F)
post-filter  : search top-k, then drop non-matching      cheap, but top-k may contain zero survivors
```

Classic failure — "filter after top-10" starves recall to 0 when the filter is selective. Prefer pre-filtering, or
over-fetch for post-filtering (`k × 10`).

### F2. Suffix array / FM-index

```
suffix array : sorted list of all suffixes         build O(n log n), find any substring in O(m log n)
FM-index     : BWT + wavelet tree, compressed      O(m) search, O(n) space, no decompression
```

This is how a genome aligner or `bowtie` finds a 30-base pattern in 3 billion characters. Overkill for tool
catalogs, essential for literal search over huge corpora.

### F3. Graph / entity indexes

Rank by *structure* instead of text: wikilinks, imports, call graphs, co-mention.

```
score(d) = α · text_relevance(d) + (1 − α) · graph_proximity(d, seeds)
```

Where a codebase's "what else touches this" answer comes from. Also how spreading-activation memory systems
(`docs/solutions/`, Hindsight pages) get their recall.

### F4. Query expansion, pseudo-relevance feedback, HyDE

```
expand : q → (q, synonyms, morphological variants)      cheap, risks drift
PRF    : run q, take top-3 docs' terms, reweight        self-tuning, unstable on bad first pass
HyDE   : generate a fake answer with an LLM, embed that, search with it
```

HyDE works because a *generated answer* looks more like the target document than a short question does. Cost: one
extra LLM call and a hallucination risk you must gate.

---

## 2. Cost cheat sheet

| Method | Build | Query | Memory | Recall |
|---|---|---|---|---|
| Substring (SIMD) | none | O(n) | none | exact |
| Regex (NFA) | O(m) | O(n·m) | O(m) | exact (within the pattern) |
| Edit distance | none | O(n·m) | O(min(n,m)) | exact (within threshold k) |
| Inverted index (BM25) | O(N·len) | O(Σ\|P(t)\|), WAND-pruned | ~0.2–0.5× corpus | exact top-k |
| Flat vector scan | none | O(N·d) | N·d·4 B | exact |
| LSH | O(N·L·k) | O(candidates) | tables × N | tunable, mediocre |
| IVF | k-means training | O((nprobe/nlist)·N·d) | + centroids | tunable |
| PQ (with refine) | k-means per subspace | O(m) per candidate | ÷32 | tunable, needs rescoring |
| HNSW | O(N log N) | O(log N · efSearch) | +50–100% | 0.95–0.99 typical |
| Cross-encoder | none | O(pairs) model passes | model size | n/a (reranker) |

Numbers to internalise: a 768-d float32 vector is 3 KB; 5,000 tools ≈ 15 MB; 5,000 × 768 exact cosine ≈ 4M
multiply-adds ≈ a few milliseconds in plain JS.

---

## 3. Which one do I need?

```
Is the query an identifier you already know?
├── yes ──────────────────────────────► literal / exact-name match first, always
└── no
    ├── Must match a shape (prefix, digits, "error CODE-\d+")? ──► regex, bounded, linear engine
    ├── Short strings, typos likely (names, tool ids)? ─────────► edit distance / trigram
    ├── Users and docs share vocabulary (10²–10⁵ docs)? ────────► BM25F, tuned k₁ / b / field weights
    │     └── Also need paraphrase or synonym recall? ──────────► + dense  →  RRF fusion
    ├── Meaning matters, wording does not? ─────────────────────► embeddings
    │     └── More than 10⁵ vectors AND p95 < ~10 ms? ──────────► HNSW or IVF-PQ (Faiss/Qdrant/pgvector)
    └── Top-3 precision IS the product? ───────────────────────► cross-encoder on the top-50
```

Default for a tool/skill catalog in the 10²–10³ range: **exact-name → BM25F → optional dense with RRF → confidence
gate**. That is four stages, no native dependencies, and every stage is debuggable with `console.log`.

---

## 4. How to tell whether any of it works

```
Recall@k   = |relevant ∩ top_k| / |relevant|          did generation keep the answer?
MRR        = mean( 1 / rank_first_relevant )           how high was the first hit?
nDCG@k     = DCG@k / IDCG@k
             DCG@k = Σᵢ relᵢ / log₂(i + 1)              graded relevance, position-discounted
p95 latency= the only latency number users feel
```

Protocol that keeps you honest:

1. Freeze a query set **before** tuning (real queries, ≥100; include zero-match and ambiguous cases).
2. Label relevance per query (0/1/2 is enough).
3. Tune on a dev split, report on a held-out split. Never tune on the split you report.
4. Report recall for generation and nDCG for ranking separately — otherwise a ranking fix can mask a recall bug.
5. Keep a deterministic adapter (fixed embeddings) so CI is reproducible; check the real model separately.
6. For ANN, measure recall **against exact brute force**, never against another ANN run.

---

## 5. Where this repository already uses each

| Family | Where | Notes |
|---|---|---|
| Exact identifier | `tool-search` `explicit-tool-reference.ts` | exact-name ranks first and skips embeddings entirely |
| Regex | `tool_search({mode:'pattern'})` | bounded pattern mode, local only |
| BM25F | `core/retrieval/bm25-index.ts` | `FIELD_WEIGHTS` + per-field average length, per-field length norm |
| Dense + exact scan | `hybrid-ranker.ts` `cosineSimilarity` | in-memory exact cosine; no ANN by design — 5,000-definition scale gate, see §D1 |
| Fusion | `hybrid-ranker.ts`, `ranking-policy.ts` | weighted lexical + semantic scores, explicit policy constants |
| Rerank | `structured-candidate-reranker.ts` | rule-based, deterministic — the "cross-encoder slot" at zero cost |
| Abstain | `confidence-policy.ts` | no-candidates / exact-name / provider-mismatch / margin decisions |
| Progressive disclosure | `dsh-skill`, `dsh-mcp-resources` | catalog holds name + one-line description; body loads on demand |
| LLM-as-retriever | this session's `tool_search` + `run_code` | the model chooses what to load — retrieval without an index |

The last row is the modern twist worth knowing: **agentic retrieval** — expose a small inventory, let the model
query it, load schemas on demand. It beats preloading everything not because the math is better, but because it
spends context only on what the step actually needs.

---

## 6. Beginner traps

1. **Comparing raw scores across retrievers.** BM25 has no ceiling; cosine is bounded. Normalise, or use RRF.
2. **Tuning `k₁`/`b` before checking tokenisation.** Most "BM25 is bad here" cases are a bad analyser (camelCase,
   `__`, unicode folding, stop-word list).
3. **Mistaking the index for the model.** Faiss is a data structure; swapping it changes latency and recall, never
   relevance semantics.
4. **Post-filtering after top-k.** Selective filters starve recall to zero. Pre-filter, or over-fetch.
5. **Evaluating on the queries you tuned on.** The most common way to ship a regression with good numbers.
6. **An ANN index that outlives its corpus.** Stale vectors return deleted tools. Invalidate on write or rebuild.
7. **Dense-only for identifiers.** `str_replace_editor` is a token, not a concept. Keep the lexical path.
8. **Forgetting the query instruction.** A 10-point nDCG drop that gets blamed on the model.
9. **Assuming longer docs rank better.** BM25's `b` and chunking decide this, not the model.
10. **No abstention path.** A forced top-1 is a wrong tool call with a confident face.

---

## 7. Glossary

| Term | Meaning |
|---|---|
| **candidate generation** | stage 1: produce a shortlist cheaply, optimise recall |
| **reranking** | stage 4: expensive reordering of a shortlist, optimise precision |
| **posting list** | the doc ids (and positions) for one term in an inverted index |
| **analyser** | tokeniser + normaliser + stemmer that turns text into index terms |
| **bi-encoder** | encodes query and doc separately; doc vectors precomputable |
| **cross-encoder** | encodes the (query, doc) pair jointly; no precomputation |
| **embedding / parameter vector** | the n-float output vector for one text |
| **ANN** | approximate nearest neighbour: fast, tunably lossy search |
| **efSearch / nprobe** | the recall-vs-latency knob of HNSW / IVF |
| **RRF** | rank-based fusion, immune to score scale |
| **nDCG** | graded, position-discounted ranking quality |
| **hybrid search** | lexical + dense, fused — the production default |

---

## 8. Further reading

- [Anthropic — tool search tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool) — the same funnel applied to tool catalogs; BM25 and regex variants, in-memory per request.
- [Anthropic — advanced tool use](https://www.anthropic.com/engineering/advanced-tool-use) — why 30–50 tools is where selection accuracy degrades.
- [Lucene BM25Similarity source](https://github.com/apache/lucene/blob/main/lucene/core/src/java/org/apache/lucene/search/similarities/BM25Similarity.java) — the exact IDF variant used above.
- [Faiss wiki — guidelines to choose an index](https://github.com/facebookresearch/faiss/wiki/Guidelines-to-choose-an-index) — when flat, IVF, PQ or HNSW.
- [HNSW paper (Malkov & Yashunin, 2016)](https://arxiv.org/abs/1603.09320) — the graph-layer construction.
- [SPLADE paper](https://arxiv.org/abs/2107.05720) — learned sparse retrieval that still fits an inverted index.
- [RRF paper (Cormack et al., 2009)](https://plg.uwaterloo.ca/~gvcormac/cormacksigir09-rrf.pdf) — why `k=60`.
