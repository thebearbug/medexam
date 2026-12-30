#!/bin/bash
# v1.7 回归批次（串行；每个脚本独立 profile / 自带清库）
# 输出：e2e/.v17-run-<name>.log（stdout+stderr），汇总见 e2e/.v17-batch-summary.txt
cd "$(dirname "$0")/.." || exit 1
OUT=e2e/.v17-batch-summary.txt
: > "$OUT"

run() {
  local name="$1"; shift
  echo "[$(date +%H:%M:%S)] START $name" >> "$OUT"
  node "e2e/$name.cjs" > "e2e/.v17-run-$name.log" 2>&1
  local code=$?
  echo "[$(date +%H:%M:%S)] END   $name exit=$code" >> "$OUT"
}

reset_profile() {
  local prof="$1"
  QA_PROFILE="$PWD/e2e/$prof" node e2e/.qa_v17_reset.cjs >> "$OUT" 2>&1
  echo "[$(date +%H:%M:%S)] RESET $prof exit=$?" >> "$OUT"
}

run qa_18_redo
run qa_21_wrong_filter
QA_PROFILE="$PWD/e2e/.qa-v17-q05" run qa_05_wrong
run qa_19_mode_switch
run qa_20_shared_progress
run qa_22_redo_grey
run qa_23_chapter_progress
run qa_24_v16_sync
run qa_25_v16_chapter_focus
run qa_26_v16_recent_label

reset_profile .qa-v11-run
run qa_14_recite
reset_profile .qa-v11-run
run qa_15_quick
reset_profile .qa-v11-run
run qa_16_bankdetail
reset_profile .qa-v11-run
run qa_reg_v11_regression
reset_profile .qa-v11-run
run qa_reg_v11_timing

run qa_17_auto_backup
run qa_17b_migrate
run qa_12_persist_layout
run qa_13_abandon
run qa_desktop

echo "[$(date +%H:%M:%S)] BATCH DONE" >> "$OUT"
