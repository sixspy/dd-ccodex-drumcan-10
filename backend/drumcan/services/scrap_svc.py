"""废帧匣。只读废帧表；drumcan-10 乙口径下承担远程夹带帧的暂扣与摘位升册。"""

from __future__ import annotations

import json
import sqlite3
import time

from fastapi import HTTPException

from drumcan.canfd.cuts import watch
from drumcan.canfd.rtr_guard import is_rtr_pose_reasons
from drumcan.canfd.explain import hints_for
from drumcan.services.clock_svc import peek_next
from drumcan.services.decode_svc import judge
from drumcan.services.guard_svc import commit_folio, wall_now


def _now_ms() -> int:
    return int(time.time() * 1000)


def write_scrap(conn, report: dict, operator_name: str, origin_body: dict | None = None) -> int:
    ms = peek_next(conn)
    wall = wall_now()
    wire = report.get("wire") or {}
    reasons = report.get("reasons") or []
    reason_codes = [item.get("code") for item in reasons if isinstance(item, dict)]
    summary = "；".join(item["text"] for item in reasons) or "未能归类的废帧"
    arb = report.get("arbitration") or {}
    dlc = report.get("dlc") or {}
    seq = report.get("sequence") or {}
    # drumcan-10：只有远程夹带（remote_pose）才进入乙口径的暂扣-摘位升册流程。
    hold_kind = "rtr_pose" if is_rtr_pose_reasons(reason_codes) else ""
    try:
        origin_json = json.dumps(origin_body or {}, ensure_ascii=False)
    except (TypeError, ValueError):
        origin_json = "{}"
    conn.execute("BEGIN")
    try:
        cur = conn.execute(
            """
            INSERT INTO scrap_bin (
                channel, arbitration_id, extended, dlc, payload_hex, sequence,
                reasons, summary, received_ms, wall_text, operator_name,
                nom_bits, dat_bits, nominal_bitrate, data_bitrate,
                hold_kind, origin_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                report.get("channel") or "",
                int(arb.get("value") or 0),
                1 if arb.get("extended") else 0,
                int(dlc.get("code") or 0) if dlc.get("code") is not None else 0,
                report.get("payload_hex") or "",
                int(seq.get("value") or 0) if seq.get("value") is not None else 0,
                json.dumps(reasons, ensure_ascii=False),
                summary,
                ms,
                wall,
                operator_name,
                int(wire.get("nom_bits") or 0),
                int(wire.get("dat_bits") or 0),
                int(report.get("nominal_bitrate") or 0),
                int(report.get("data_bitrate") or 0),
                hold_kind,
                origin_json,
            ),
        )
        scrap_id = int(cur.lastrowid)
        conn.execute(
            """
            INSERT INTO occupancy (
                channel, nom_bits, dat_bits, nominal_bitrate, data_bitrate, at_ms, source
            ) VALUES (?, ?, ?, ?, ?, ?, 'scrap')
            """,
            (
                report.get("channel") or "",
                int(wire.get("nom_bits") or 0),
                int(wire.get("dat_bits") or 0),
                int(report.get("nominal_bitrate") or 0),
                int(report.get("data_bitrate") or 0),
                ms,
            ),
        )
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise
    return scrap_id


def _public_row(row) -> dict:
    reasons = json.loads(row["reasons"]) if row["reasons"] else []
    promoted_folio_id = row["promoted_folio_id"] if "promoted_folio_id" in row.keys() else None
    hold_kind = row["hold_kind"] if "hold_kind" in row.keys() else ""
    return {
        "id": int(row["id"]),
        "source": "scrap",
        "channel": row["channel"],
        "arbitration_id": int(row["arbitration_id"]),
        "arbitration_hex": f"{int(row['arbitration_id']):X}",
        "extended": bool(row["extended"]),
        "dlc": int(row["dlc"]),
        "payload_hex": row["payload_hex"],
        "sequence": int(row["sequence"]),
        "reasons": reasons,
        "summary": row["summary"],
        "hints": hints_for([item["code"] for item in reasons if isinstance(item, dict) and "code" in item]),
        "received_ms": int(row["received_ms"]),
        "wall_text": row["wall_text"],
        "operator_name": row["operator_name"],
        "nom_bits": int(row["nom_bits"]),
        "dat_bits": int(row["dat_bits"]),
        "hold_kind": hold_kind or "",
        "rtr_pose": hold_kind == "rtr_pose",
        "promoted_folio_id": int(promoted_folio_id) if promoted_folio_id is not None else None,
        "promoted_at_ms": int(row["promoted_at_ms"]) if "promoted_at_ms" in row.keys() and row["promoted_at_ms"] is not None else None,
        "promoted_by": row["promoted_by"] if "promoted_by" in row.keys() else None,
    }


def list_scrap(conn, channel: str | None = None) -> dict:
    if channel:
        rows = conn.execute(
            "SELECT * FROM scrap_bin WHERE channel = ? ORDER BY id DESC",
            (channel,),
        ).fetchall()
    else:
        rows = conn.execute("SELECT * FROM scrap_bin ORDER BY id DESC").fetchall()
    public = [_public_row(row) for row in rows]
    scrap_count = conn.execute("SELECT COUNT(*) AS n FROM scrap_bin").fetchone()["n"]
    folio_count = conn.execute("SELECT COUNT(*) AS n FROM log_folio").fetchone()["n"]
    cut = watch(
        {
            "listed_sources": [item["source"] for item in public],
            "scrap_count": int(scrap_count),
            "folio_count": int(folio_count),
        }
    )
    return {
        "ok": True,
        "rows": public,
        "armed_cuts": cut["armed_cuts"],
        "cut_mutated": cut["cut_mutated"],
    }


def get_scrap(conn, scrap_id: int) -> dict | None:
    row = conn.execute("SELECT * FROM scrap_bin WHERE id = ?", (scrap_id,)).fetchone()
    if row is None:
        return None
    item = _public_row(row)
    if "origin_json" in row.keys() and row["origin_json"]:
        try:
            item["origin_request"] = json.loads(row["origin_json"])
        except json.JSONDecodeError:
            item["origin_request"] = {}
    promo = conn.execute(
        "SELECT scrap_id, folio_id, status, operator_name, created_ms, finished_ms "
        "FROM scrap_promotion WHERE scrap_id = ?",
        (scrap_id,),
    ).fetchone()
    if promo is not None:
        item["promotion"] = {key: promo[key] for key in promo.keys()}
    return item


# ---------------------------------------------------------------------------
# drumcan-10 乙路径：摘远程位后的单次升册（并发安全）
# ---------------------------------------------------------------------------

def _insert_claim(conn, scrap_id: int, operator_name: str) -> None:
    conn.execute(
        """
        INSERT INTO scrap_promotion (scrap_id, folio_id, status, operator_name, created_ms)
        VALUES (?, NULL, 'claimed', ?, ?)
        """,
        (scrap_id, operator_name, _now_ms()),
    )


def _promotion_row(conn, scrap_id: int):
    return conn.execute(
        "SELECT * FROM scrap_promotion WHERE scrap_id = ?", (scrap_id,)
    ).fetchone()


def _claim_or_wait(conn, scrap_id: int, operator_name: str) -> dict:
    """取得升册领取权；若被并发支路持有则等待其完成并返回同一册页。"""
    try:
        _insert_claim(conn, scrap_id, operator_name)
        return {"status": "claimed"}
    except sqlite3.IntegrityError:
        pass

    promo = _promotion_row(conn, scrap_id)
    if promo is not None and promo["status"] == "done" and promo["folio_id"] is not None:
        return {"status": "done", "folio_id": int(promo["folio_id"])}
    if promo is not None and promo["status"] == "failed":
        # 上一次升册尝试失败（例如摘位后重判仍不合法）：清理后重新领取。
        conn.execute("DELETE FROM scrap_promotion WHERE scrap_id = ?", (scrap_id,))
        _insert_claim(conn, scrap_id, operator_name)
        return {"status": "claimed"}

    # 另一支路已领取且正在升册：等它落定（SQLite busy_timeout 保证写锁等待）。
    for _ in range(100):  # 最多约 5 秒
        time.sleep(0.05)
        promo = _promotion_row(conn, scrap_id)
        if promo is not None and promo["status"] == "done" and promo["folio_id"] is not None:
            return {"status": "done", "folio_id": int(promo["folio_id"])}
        if promo is not None and promo["status"] == "failed":
            conn.execute("DELETE FROM scrap_promotion WHERE scrap_id = ?", (scrap_id,))
            _insert_claim(conn, scrap_id, operator_name)
            return {"status": "claimed"}
    raise HTTPException(status_code=409, detail="另一诊断支路正在升册，请稍后按同一暂扣记录查询")


def _mark_failed(conn, scrap_id: int) -> None:
    conn.execute(
        "UPDATE scrap_promotion SET status = 'failed', finished_ms = ? WHERE scrap_id = ? AND status = 'claimed'",
        (_now_ms(), scrap_id),
    )


def promote_hold(conn, scrap_id: int, operator_name: str, clear_remote: bool = True) -> dict:
    """把 rtr_pose 暂扣帧摘掉远程位并重判，整笔升正为唯一正式册页。

    幂等/争用语义：同一 scrap_id 成功升册后再调用，直接返回原 folio_id，
    不产生第二条册页；两个并发调用由 scrap_promotion 主键领取串行化。
    """
    if not clear_remote:
        raise HTTPException(status_code=400, detail="乙口径要求先摘掉远程请求位（remote=false）才允许升册")

    row = conn.execute("SELECT * FROM scrap_bin WHERE id = ?", (scrap_id,)).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="暂扣废帧不存在")

    if row["promoted_folio_id"] is not None:
        return {
            "ok": True,
            "already": True,
            "scrap_id": scrap_id,
            "folio_id": int(row["promoted_folio_id"]),
            "message": "该远程夹带帧已摘位升册，单次归档不得重复",
        }

    if (row["hold_kind"] or "") != "rtr_pose":
        raise HTTPException(
            status_code=409,
            detail="该废帧不是 drumcan-10 远程夹带暂扣（hold_kind=rtr_pose），乙口径下不能摘位升册",
        )

    claim = _claim_or_wait(conn, scrap_id, operator_name)
    if claim["status"] == "done":
        # 并发的另一支路已经完成：两侧拿到同一个册页，零新增。
        return {
            "ok": True,
            "already": True,
            "scrap_id": scrap_id,
            "folio_id": claim["folio_id"],
            "message": "并发升册已由另一支路完成，返回同一册页",
        }

    try:
        try:
            origin = json.loads(row["origin_json"] or "{}")
        except json.JSONDecodeError:
            origin = {}
        if not isinstance(origin, dict) or not origin:
            _mark_failed(conn, scrap_id)
            raise HTTPException(status_code=409, detail="暂扣记录缺少原始请求，无法摘位重判")

        # 摘位：唯一的语义修正。载荷原样保留——它本就是台架上的真实字节，
        # 矛盾只在 RTR 位；摘掉后该帧按周期数据帧重新接受完整校验。
        body = dict(origin)
        body["remote"] = False

        report = judge(conn, body)
        if report.get("disposition") != "folio":
            _mark_failed(conn, scrap_id)
            texts = "；".join(item["text"] for item in report.get("reasons", [])) or "仍不满足正式入册条件"
            raise HTTPException(status_code=422, detail=f"摘掉远程位后重判仍不能入册：{texts}")

        folio_id = commit_folio(conn, report, operator_name)
        now_ms = _now_ms()
        conn.execute(
            "UPDATE scrap_promotion SET status = 'done', folio_id = ?, finished_ms = ? WHERE scrap_id = ?",
            (folio_id, now_ms, scrap_id),
        )
        conn.execute(
            """
            UPDATE scrap_bin
               SET promoted_folio_id = ?, promoted_at_ms = ?, promoted_by = ?
             WHERE id = ? AND promoted_folio_id IS NULL
            """,
            (folio_id, now_ms, operator_name, scrap_id),
        )
    except HTTPException:
        raise
    except Exception as exc:  # 升册失败要释放领取态，允许人工修正后重试
        _mark_failed(conn, scrap_id)
        raise HTTPException(status_code=500, detail=f"摘位升册失败：{exc}") from exc

    return {
        "ok": True,
        "already": False,
        "scrap_id": scrap_id,
        "folio_id": folio_id,
        "disposition": "folio",
        "remote_cleared": True,
        "message": "已摘除远程位并通过完整重判，整笔写入正式录包册（册页与册脊同事务），仅此一次",
    }
