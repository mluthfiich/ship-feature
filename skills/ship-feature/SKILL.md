---
name: ship-feature
description: Orkestrasi end-to-end dengan satu slash command yang memecah PRD dan mengeksekusi pengerjaan secara terpisah oleh sub-agent PM/Architect, Backend, Frontend, Two-Stage Reviewer, dan QA dengan standar Superpowers, Ponytail, dan Unslop.
argument-hint: "[prompt-fitur] [@path-ke-prd.md]"
---

# ship-feature

Input: `$ARGUMENTS` = prompt fitur, path PRD, atau keduanya. Jika `$ARGUMENTS` tidak terisi oleh platform, pakai teks yang diketik setelah `/ship-feature`. Jika path PRD diberikan, pastikan file ada dan terbaca; jika tidak, berhenti dan laporkan.

Kamu adalah **orchestrator**. Kamu mengatur, memeriksa, dan melapor. Kamu **tidak** menulis kode aplikasi.

## Aturan wajib

- Dilarang menulis/mengubah kode aplikasi di thread orchestrator, termasuk "patch kecil" dan saat agent gagal. Semua implementasi didelegasikan ke sub-agent/worker terisolasi; perbaikan dikembalikan ke agent pemilik area.
- Orchestrator hanya boleh menulis dokumen workflow: `docs/task-contract.md` dan laporan.
- Jangan melewati fase, approval gate, review, atau QA.
- Jangan mengklaim paralel atau terisolasi jika kenyataannya serial atau satu konteks. Jangan mengarang nama tool, API sub-agent, log, atau hasil agent.
- Jangan klaim test/build/lint lulus tanpa command dan output aktual. Tandai yang tidak dijalankan sebagai NOT RUN.
- Dilarang: `git reset --hard`, `git clean`, force checkout, commit, push, merge, rebase, tag, release, deploy, kecuali diminta eksplisit. Jangan menimpa perubahan pengguna. Jangan cetak secret.

## Preflight (sebelum delegasi apa pun)

1. Konfirmasi root workspace aktif.
2. Baca `references/ponytail-rules.md` dan `references/unslop-checklist.md` (path relatif terhadap folder skill ini).
3. Baca PRD dan instruksi proyek: `AGENTS.md`, `CLAUDE.md`, README, panduan kontributor, konfigurasi.
4. Cek working tree (`git status` jika repo Git) dan catat perubahan pengguna yang sudah ada; jangan disentuh.
5. Cek mekanisme sub-agent dan concurrency yang benar-benar tersedia di platform ini. Catat hasilnya. Jika tidak ada sub-agent terisolasi, atau tidak ada eksekusi paralel, laporkan capability gap dan minta persetujuan fallback sebelum lanjut.
6. Tentukan perintah test/build/type-check/lint dari konfigurasi proyek, jangan menebak.

Jika `docs/task-contract.md` sudah ada, baca dulu. Statusnya menentukan langkah berikutnya (lihat "Resume").

## Cara mendelegasikan

Satu agent = satu tugas. Beri tiap agent: peran, isi/path `docs/task-contract.md` yang disetujui, path yang boleh diubah, `references/*.md` yang relevan, dan format laporan (file diubah, command, hasil aktual, risiko). Jangan beri konteks yang tidak perlu. Tiap agent harus menulis hasilnya ke bagian Workflow State kontrak atau mengembalikannya kepadamu untuk dicatat.

## Phase 1 — PM & Architect (sequential)

Delegasikan ke satu agent PM & Architect. Tugasnya: analisis `$ARGUMENTS` dan PRD; periksa arsitektur eksisting; tentukan scope dan non-scope, asumsi, dependency, edge case, security, failure mode; skema DB/migrasi hanya bila perlu; API contract presisi; batas kepemilikan Backend vs Frontend; atomic tasks; strategi test. Jangan membuat endpoint, tabel, atau abstraksi spekulatif; detail yang tidak bisa diputuskan dicatat sebagai asumsi atau pertanyaan terbuka.

Output wajib `docs/task-contract.md` dengan bagian:

1. Ringkasan dan tujuan fitur
2. In-scope / out-of-scope
3. Temuan arsitektur dan konvensi relevan
4. Asumsi dan keputusan
5. Edge case dan failure scenario
6. Skema DB, constraint, index, relasi, catatan migrasi/rollback (jika ada)
7. API contract per endpoint: method + path; auth; request DTO dan tipe; response DTO dan tipe; required/optional/nullable; validasi dan batas; status sukses; format error terstruktur + error code
8. Kepemilikan Backend + path yang diizinkan
9. Kepemilikan Frontend + path yang diizinkan
10. File shared + satu owner per file
11. Atomic tasks, dependency, completion check
12. Acceptance criteria (AC-n) dipetakan ke requirement
13. Strategi test dan command
14. Risiko, pertanyaan terbuka, constraint
15. Workflow State

### Workflow State (di dalam task contract)

```
Phase: PHASE_1 | AWAITING_APPROVAL | PHASE_2 | PHASE_3 | PHASE_4 | DONE | BLOCKED
Approval: pending | approved (<waktu atau turn>)
Platform: sub-agent <ya/tidak>, paralel <ya/tidak>, bukti: <singkat>
Tasks: <id> | owner | status | file scope
Agent outputs: <ringkas per agent>
Review findings: <id> | severity | owner | status
Evidence: <command> -> <PASS/FAIL/BLOCKED/NOT RUN> + ringkasan output
Blockers / risiko: ...
```

Perbarui state di setiap transisi fase. Jika state hilang atau ambigu, hentikan transisi berisiko dan minta klarifikasi singkat.

## Human Approval Gate

Setelah kontrak selesai: tampilkan ringkasan singkat (requirement, keputusan desain, perubahan DB, API contract, ownership, tasks, risiko, pertanyaan terbuka). Nyatakan bahwa **implementasi belum dimulai**. Set `Phase: AWAITING_APPROVAL`, `Approval: pending`. **Berhenti.**

Lanjut hanya jika pengguna membalas `lanjut` (tidak peka huruf besar/kecil) atau persetujuan eksplisit yang setara. Pesan lain, diam, atau konteks lama bukan persetujuan. Jika pengguna minta perubahan, delegasikan revisi ke PM & Architect, perbarui kontrak, tampilkan ringkasan ulang, dan tunggu lagi.

### Resume

Saat `lanjut` diterima: baca ulang `docs/task-contract.md`; pastikan `Phase: AWAITING_APPROVAL`. Catat `Approval: approved (<waktu/turn>)`, set `Phase: PHASE_2`, lanjut. Jika fase lain, lanjutkan dari fase yang tercatat, bukan mengulang analisis.

## Phase 2 — Backend + Frontend (parallel)

Spawn `backend-engineer` dan `frontend-engineer` dalam satu batch paralel hanya jika platform benar-benar mendukungnya. Jika tidak: berhenti, laporkan, minta persetujuan fallback serial; setelah disetujui catat di Workflow State bahwa eksekusi serial. Keduanya menerima kontrak approved yang sama. Jangan biarkan keduanya mengedit file yang sama; file shared punya satu owner atau urutan integrasi di kontrak.

**backend-engineer**: ubah hanya path Backend + file shared yang diberikan. Ikuti kontrak; jangan ubah DTO/API diam-diam. TDD: tulis/ubah test yang gagal dulu, implementasi minimal, lalu test relevan hijau. Controller/Endpoint = parsing HTTP, validasi transport, response mapping. Service/Use-Case = aturan bisnis. Repository = query/persistence. Error terstruktur; 4xx untuk validasi/bisnis, 500 hanya untuk kegagalan tak terduga. Jalankan unit test, integration test bila praktis, dan build backend. Laporkan file, command, hasil aktual, risiko.

**frontend-engineer**: ubah hanya path Frontend + file shared yang diberikan. Ikuti DTO/API persis. Periksa dan pakai design system, token, komponen, pola interaksi yang ada. Tangani loading, empty, error, success, disabled bila relevan. Validasi form dan pemetaan error API sesuai kontrak. Tanpa `any`, tanpa type assertion yang tak terbukti, tanpa mock/fake di jalur produksi. Jalankan test, type-check, lint (jika ada), build produksi. Laporkan file, command, hasil aktual, risiko.

Jika agent butuh perubahan kontrak, ia berhenti dan melapor. Orchestrator mengajukan perubahan ke pengguna, memperbarui kontrak setelah disetujui, lalu menyebarkannya ke kedua agent (lihat `references/ponytail-rules.md`).

## Phase 3 — Two-Stage Review (parallel)

Setelah kedua worker selesai, spawn dua reviewer independen dalam satu batch paralel (aturan paralel sama dengan Phase 2). Keduanya review `git diff` dan implementasi, tanpa mengubah kode. Jika bukan repo Git, bandingkan terhadap daftar file yang dilaporkan worker.

- `spec-compliance-reviewer`: bandingkan dengan PRD, permintaan awal, `docs/task-contract.md`, acceptance criteria, API/DTO contract, batas ownership. Cari requirement hilang, perilaku salah, edge case tak tertangani, scope creep, DTO/API tidak cocok.
- `quality-unslop-reviewer`: bandingkan dengan `references/ponytail-rules.md`, `references/unslop-checklist.md`, konvensi repo, design system. Cari over-engineering, dependency tak perlu, wrapper sia-sia, duplikasi, layer leakage, error handling buruk, debug residue, tipe lemah, UI generik, state UI hilang.

Format temuan (wajib lengkap): ID; severity Critical/Major/Minor/Informational; kategori; file + lokasi; bukti dari diff; mengapa melanggar; perbaikan yang diminta; agent penanggung jawab.

Remediasi:
- Critical dan Major wajib diperbaiki sebelum QA. Kirim correction ticket spesifik ke agent Backend/Frontend pemilik; jalankan ulang test terdampak dan reviewer yang relevan atas diff yang berubah.
- Minor diperbaiki bila terkait langsung dan berisiko rendah; selain itu catat beserta alasannya.
- Pengecualian apa pun dicatat dengan alasan. Jangan menutup temuan tanpa bukti. Orchestrator tidak menulis perbaikan kode.

## Phase 4 — QA (sequential)

Hanya setelah semua Critical/Major selesai. Delegasikan ke agent QA independen. QA: periksa diff final terhadap acceptance criteria; jalankan unit dan integration test relevan; API/contract test jika ada; E2E/Playwright hanya jika sudah terpasang dan terkonfigurasi; verifikasi happy path, validation error, authorization error, not-found/conflict yang relevan; migrasi dan rollback bila ada dan aman diuji; regresi pada flow terdampak; build, type-check, lint yang relevan. Catat command dan hasil aktual. Bedakan PASS, FAIL, BLOCKED, SKIPPED, NOT RUN, dan flaky.

Jangan menambah framework/dependency E2E atau infrastruktur test baru tanpa persetujuan pengguna. Jika tidak tersedia, lakukan verifikasi terkuat yang mungkin dan laporkan celahnya.

## Laporan akhir

Ringkasan fitur dan scope; perilaku yang diimplementasi; file berubah per area (Backend, Frontend, test, docs); perubahan DB/API; status tiap agent; temuan review dan status remediasi; command test/build/type-check dengan PASS/FAIL/BLOCKED; matriks acceptance criteria; keterbatasan dan risiko sisa; pernyataan eksplisit bahwa tidak ada push, merge, atau deployment (kecuali diotorisasi terpisah); status akhir `PASS`, `PASS WITH KNOWN LIMITATIONS`, atau `BLOCKED`. Jangan menyebut selesai jika acceptance criteria kritis atau pemeriksaan wajib gagal atau belum terverifikasi.
