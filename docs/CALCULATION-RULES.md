# Calculation rules and risk register

This is the specification the engine (`src/engine/`) implements and the tests verify. If code and this document
disagree, one of them is a bug: resolve it deliberately and update both.

## 1. Numeric representation

- An IPv4 address is an unsigned 32-bit integer in a JS `number` (0 … 4 294 967 295). All values and sizes are below
  2^53, so `number` arithmetic is exact. BigInt is not needed.
- A block of prefix `p` has `size(p) = 2^(32−p)` addresses. `size(0) = 4 294 967 296` **does not fit in uint32**.
- `end(cidr) = start + size − 1` (inclusive). Intervals everywhere are inclusive `[start, end]`.
- Bitwise operators work on signed int32 in JS. Therefore: normalise with `>>> 0`; never shift by 32
  (`x << 32 === x`); never apply bitwise ops to a size that may be 2^32. `maskInt(0)` is special-cased to `0`.
- Percentages and the fragmentation score are floating point **for display only**; they never feed a boundary.

## 2. Parsing and validity

| Rule | Behaviour |
| --- | --- |
| Address | Exactly four decimal octets `a.b.c.d`, each 0–255. Short forms (`10.1`), extra octets, signs, whitespace inside, and hex/octal are rejected. |
| Leading zeros | `010.0.0.1` is **rejected** (ambiguous with octal). `0` alone is fine. |
| Prefix | One or two decimal digits, value 0–32, no sign (`/33`, `/-1`, `/024`, `/2x` rejected). A missing prefix is an error, except where an importer explicitly allows a bare host (`/32`, flagged with a warning). |
| Alignment | A CIDR is valid only if `start mod size(prefix) = 0`. `10.0.0.5/24` is **rejected**, not masked, and the error names the correct network address (`10.0.0.0/24`). |
| Whitespace | Leading/trailing whitespace is trimmed. |

`ip-num` 1.6.2 is used only for dotted-quad parsing. It returns BigInt and **accepts** host bits, so alignment is
this project's responsibility (`parseCidr`).

## 3. Per-subnet properties

For `/p`, network `N`, `size = 2^(32−p)`:

| Prefix | Network | Broadcast | First usable | Last usable | Usable hosts (RFC 3021 mode, default) | Usable (legacy mode) |
| --- | --- | --- | --- | --- | --- | --- |
| /0 … /30 | N | N + size − 1 | N + 1 | N + size − 2 | size − 2 | size − 2 |
| /31 | N | none | N | N + 1 | 2 (point-to-point, RFC 3021) | 0 |
| /32 | N | none | N | N | 1 (host route) | 0 |

Mask = `(0xFFFFFFFF << (32−p)) >>> 0` (0 for /0). Wildcard = `~mask >>> 0`.
`/30` has 2 usable hosts in both modes.

Host count → prefix (`prefixForHosts`): the **longest** prefix whose host capacity ≥ requested hosts, searching /32 → /0
(Standard) or /28 → /16 (AWS). Requests below the AWS minimum clamp to /28; requests above /16 capacity fail.
Examples: Standard 254 → /24, 255 → /23, 2 → /31 (RFC 3021) or /30 (legacy), 3 → /29. AWS 251 → /24, 252 → /23, 11 → /28.

## 4. AWS rules (VPC user guide: vpc-cidr-blocks, subnet-sizing)

- VPC CIDR and subnet size: **/16 to /28** inclusive.
- Reserved per subnet (offsets from the network address): `+0` network address, `+1` VPC router, `+2` DNS
  (base of the subnet plus two), `+3` future use, `size−1` last address (broadcast unsupported). Addresses that
  coincide for tiny blocks are counted once. `assignable = size − |reserved|` (a /24 → 251, /28 → 11, /16 → 65 531).
  Reserved counts are computed from the CIDR, never from a table.
- A subnet must be contained in **one** associated VPC CIDR; a block spanning two adjacent VPC CIDRs is out of range.
  Subnets in one VPC must not overlap.
- Up to 1 primary + 4 secondary CIDRs (default quota of 5; the AWS quota is adjustable, this app enforces 5).
- Associated CIDRs must not overlap each other. Association restrictions (existing block → forbidden new block):
  `10.0.0.0/8` → `172.16.0.0/12`, `192.168.0.0/16`, `198.19.0.0/16`;
  `172.16.0.0/12` → `10.0.0.0/8`, `192.168.0.0/16`, `172.31.0.0/16`, `198.19.0.0/16`;
  `192.168.0.0/16` → `10.0.0.0/8`, `172.16.0.0/12`, `198.19.0.0/16`;
  `198.19.0.0/16` → any RFC 1918; non-RFC 1918 (incl. `100.64.0.0/10`) → RFC 1918 and `198.19.0.0/16`.
  Never allowed: `0.0.0.0/8`, `127.0.0.0/8`, `169.254.0.0/16`, `224.0.0.0/4`. `172.17.0.0/16` is a warning.
  The documented 10.0.0.0/15 sentence is ambiguous, so it is applied only as a **warning**.
- Public vs private is decided by route tables. The app stores a user-declared `routing` field and never infers it.

## 5. Splitting, merging, joining

- Split `C` into `/q` (`q > p`, `q ≤ 32`): children `C.start + i·2^(32−q)` for `i = 0 … 2^(q−p) − 1`. Children
  tile the parent exactly. Limit 4 096 children per operation. AWS refuses `q > 28`.
- A block that already contains allocations cannot be split; split its leaves or join it first.
- Parent of `C`: `start − (start mod size(p−1))`, prefix `p−1` (none for /0). Sibling: the other half of the parent.
- **Merge** of `C` with its sibling is allowed only when the parent lies inside a configured parent/VPC CIDR and the
  sibling is free or a single allocation exactly equal to the sibling. A free sibling is absorbed.
- **Join** replaces all allocations inside a target block with one allocation (metadata from the lowest-addressed).
- Nothing ever merges across a parent boundary, including two adjacent parents.

## 6. Free-range algorithm

For each parent (evaluated independently, then summed):

1. `effective = parent − (all earlier parents)` by interval subtraction, so overlapping parents are counted once.
2. `taken` = union of valid allocations assigned to the parent (first parent that fully contains them).
3. Gaps = `effective − taken` (interval subtraction on inclusive intervals).
4. Each gap `[a, b]` is converted to the **minimal set of maximal aligned blocks**: at cursor `c`, take
   `size = lowbit(c)` (2^32 for 0), halve while `size > b − c + 1`, emit, advance. This is exact, aligned and never
   crosses `b`, so it never crosses a parent boundary.

Invariants (tested, including randomized): free blocks never overlap an allocation or each other; each is aligned;
each is maximal (its buddy-parent is not wholly free unless that would exceed the parent); and
`allocated + free = total` for every design, including designs containing invalid or overlapping rows.

`capacityForPrefix(free, p) = Σ 2^(p − f.prefix)` over free blocks with `f.prefix ≤ p`.

## 7. Overlap and range classification

- Two CIDRs overlap iff `a.start ≤ b.end ∧ b.start ≤ a.end`. Nested counts as overlap; adjacent does not.
- Allocation status: `invalid` (unparseable, misaligned, or AWS prefix outside /16–/28), `out-of-range` (not
  contained in one parent), `overlap` (intersects another allocation), else `ok`.
- Invalid/overlapping rows stay in the design, are reported, and are excluded from space maths as follows:
  unparseable and out-of-range rows consume nothing; overlapping rows are counted once via interval union.
  AWS rows with a bad prefix but a valid in-VPC CIDR still occupy their space.

## 8. Auto allocation

1. Resolve each requirement to a prefix (explicit prefix, or host count per §3).
2. Sort by descending size (ascending prefix), stable on input order.
3. Candidates = free blocks with `prefix ≤ needed`. **First fit**: lowest start address. **Best fit**: longest prefix
   (smallest block), ties by lowest address. Place at the block start; the remainder is
   `intervalToCidrs([placed.end + 1, block.end])`.
4. A requirement fails only when no free block can hold it; nothing is ever placed on top of anything else.

## 9. Metrics

- Utilisation = allocated ÷ total.
- **Fragmentation** = `1 − largestFreeCIDR ÷ totalFreeAddresses` (0 when all free space is one block; "none" when there
  is no free space). Bands: low < 0.25, moderate 0.25–0.60, high ≥ 0.60. It uses the largest *CIDR block*, not the
  largest contiguous interval, because only a CIDR block can be allocated as one subnet.
- Unallocated CIDR space is reported separately from unused hosts inside allocated subnets, which are only reported
  when the user supplies "hosts in use".
- Recommendations are generated from these numbers only.

## 10. Risk register

| # | Risk | Mitigation / test |
| --- | --- | --- |
| R1 | Signed 32-bit bitwise results, `x << 32`, `~x` negative | `>>> 0`, `maskInt` special case, boundary tests at /0, /1, /31, /32, 255.255.255.255 |
| R2 | /0 size = 2^32 overflows uint32 | sizes are plain numbers; whole-space and /8 parent tests |
| R3 | Host bits silently masked (ip-num accepts `10.0.0.1/24`) | own strict `parseCidr`; misaligned tests with suggested network address |
| R4 | Octal ambiguity (`010.0.0.1`) | rejected; tests |
| R5 | Inclusive-interval off-by-one in subtraction/overlap | brute-force bitmap comparison, 400 randomized rounds |
| R6 | Free blocks not maximal / crossing parent | randomized maximality + parent-boundary tests |
| R7 | Allocated + free ≠ total with bad data | invariant tests incl. invalid, overlapping, out-of-range rows |
| R8 | Parents overlapping or adjacent double-counted / merged | effective-interval masking; multi-parent tests |
| R9 | /31 and /32 semantics wrong | explicit tests in both host modes |
| R10 | AWS reserved count wrong for small or large blocks | table test for /16…/29, offsets test |
| R11 | Subnet spanning two VPC CIDRs accepted | explicit out-of-range test |
| R12 | Map/table/tree/export diverge | single `evaluate()`; tree derived from allocations; free = tree free leaves (tested); exports re-read in tests |
| R13 | Combinatorial explosion on split | 4 096-child limit; performance test (4 096 subnets < 1.5 s); virtualised lists; folded sub-pixel map nodes |
| R14 | String `replaceAll` `$$` pitfall dropping HCL escapes | replacer functions; test (a real bug caught) |
| R15 | Spreadsheet formula injection via names | Excel cells written as text; CSV export prefixes `= + - @` with `'` and import reverses it |
| R16 | Hostile imports / share links (prototype pollution, huge input) | `sanitizeDesign`: type/length/colour checks, 20 000-row cap, id uniqueness |
| R17 | Data loss on fast reload | autosave flushed on `pagehide` |
| R18 | AWS documentation drift (restrictions, quotas) | rules isolated in `aws.ts`, linked to the docs in-app, ambiguous rule demoted to a warning |
| R19 | Tooling: Vitest on lowercase Windows drive letter | `npm test` wrapper; documented |
| R20 | Workbooks valid for ExcelJS but not desktop Excel | **not verified** in desktop Excel; open a generated workbook manually before relying on it |
