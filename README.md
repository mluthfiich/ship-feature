# ship-feature

Skill `/ship-feature` untuk Claude Code dan Antigravity (VS Code). Satu command mengorkestrasi fitur dari PRD sampai verifikasi: PM/Architect, Backend, Frontend, dua reviewer, lalu QA, dengan approval manusia sebelum implementasi.

## Pasang

Pilih satu cara. Jangan gabungkan beberapa cara untuk proyek yang sama.

### Claude Code (plugin)

```text
/plugin marketplace add mluthfiich/ship-feature
/plugin install ship-feature@ship-feature
```

Plugin Claude Code umumnya bernama-ruang (`/ship-feature:ship-feature`); apakah `/ship-feature` saja juga berlaku belum diuji. Jika Anda ingin command `/ship-feature` polos, pakai `npx` di bawah.

### Antigravity (plugin)

```bash
agy plugin install https://github.com/mluthfiich/ship-feature
```

Itu perintah CLI `agy`. Apakah plugin yang terpasang lewat CLI juga muncul di Antigravity VS Code belum diuji.

### npx (semua platform, tanpa plugin)

Di root proyek Anda:

```bash
npx github:mluthfiich/ship-feature
```

Itu menyalin skill ke `.claude/skills/ship-feature/` (Claude Code) dan `.agents/skills/ship-feature/` (Antigravity).

| Opsi | Fungsi |
|---|---|
| `--global` | pasang ke `~/.claude/skills` dan `~/.agents/skills`, berlaku untuk semua proyek |
| `--claude` | hanya Claude Code |
| `--antigravity` | hanya Antigravity |
| `--force` | timpa instalasi yang sudah ada (tanpa ini, folder yang sudah ada dilewati) |

Setelah terpasang, mulai sesi baru di Claude Code, atau jalankan `Developer: Reload Window` di VS Code, lalu ketik `/ship-feature`.

Jangan pasang secara global dan per proyek sekaligus untuk proyek yang sama; dua salinan bernama sama bisa saling menimpa.

## Pakai

```text
/ship-feature [prompt-fitur] [@path-ke-prd.md]
```

Alurnya: analisis dan `docs/task-contract.md`, berhenti menunggu Anda membalas `lanjut`, implementasi Backend dan Frontend dengan TDD, review spec dan kualitas, lalu QA dan laporan akhir. Status workflow disimpan di `docs/task-contract.md` supaya bisa dilanjutkan setelah pergantian konteks. Skill tidak melakukan commit, push, atau deploy.

## Persyaratan dan batasan

- Node.js 18 atau lebih baru untuk installer.
- Skill butuh platform yang bisa men-spawn sub-agent. Jika tidak ada, skill berhenti dan meminta persetujuan untuk fallback serial; ia tidak berpura-pura paralel.
- Teruji di Claude Code: discovery, invocation, approval gate, resume, review, remediasi, dan QA.
- Antigravity di VS Code: belum teruji (discovery, invocation, sub-agent). Struktur file sesuai dokumentasi resminya.
- Eksekusi paralel belum terbukti tumpang tindih; yang terbukti hanya peluncuran dua agent dalam satu batch.

## Lepas

Hapus folder `ship-feature` dari `.claude/skills/` dan `.agents/skills/`.
