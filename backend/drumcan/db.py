"""SQLite 连接与表结构。录包时钟、册页、册脊、废帧和占用分表存放。"""

from __future__ import annotations

import sqlite3

from drumcan.config import db_path

SCHEMA = """
CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS operators (
    id INTEGER PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    pass_hash TEXT NOT NULL,
    pass_salt TEXT NOT NULL,
    display_name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    operator_id INTEGER NOT NULL,
    created_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS channels (
    name TEXT PRIMARY KEY,
    note TEXT NOT NULL,
    nominal_bitrate INTEGER NOT NULL,
    data_bitrate INTEGER NOT NULL,
    load_threshold_pct REAL NOT NULL,
    clock_hz INTEGER NOT NULL,
    nom_prescaler INTEGER NOT NULL,
    nom_tseg1 INTEGER NOT NULL,
    nom_tseg2 INTEGER NOT NULL,
    nom_sjw INTEGER NOT NULL,
    dat_prescaler INTEGER NOT NULL,
    dat_tseg1 INTEGER NOT NULL,
    dat_tseg2 INTEGER NOT NULL,
    dat_sjw INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS filters (
    id INTEGER PRIMARY KEY,
    channel TEXT NOT NULL,
    id_value INTEGER NOT NULL,
    id_mask INTEGER NOT NULL,
    extended INTEGER NOT NULL,
    label TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ecu_registry (
    id INTEGER PRIMARY KEY,
    channel TEXT NOT NULL,
    ecu_name TEXT NOT NULL,
    arbitration_id INTEGER NOT NULL,
    extended INTEGER NOT NULL,
    tec INTEGER NOT NULL,
    rec INTEGER NOT NULL,
    UNIQUE(channel, arbitration_id, extended)
);

CREATE TABLE IF NOT EXISTS log_folio (
    id INTEGER PRIMARY KEY,
    channel TEXT NOT NULL,
    arbitration_id INTEGER NOT NULL,
    extended INTEGER NOT NULL,
    ecu_name TEXT NOT NULL,
    dlc INTEGER NOT NULL,
    payload_hex TEXT NOT NULL,
    payload_len INTEGER NOT NULL,
    brs INTEGER NOT NULL,
    esi INTEGER NOT NULL,
    remote INTEGER NOT NULL,
    sequence INTEGER NOT NULL,
    crc_hex TEXT NOT NULL,
    stuff_count INTEGER NOT NULL,
    nom_bits INTEGER NOT NULL,
    dat_bits INTEGER NOT NULL,
    nominal_bitrate INTEGER NOT NULL,
    data_bitrate INTEGER NOT NULL,
    clean INTEGER NOT NULL,
    fault_tags TEXT NOT NULL,
    received_ms INTEGER NOT NULL,
    wall_text TEXT NOT NULL,
    retry_count INTEGER NOT NULL,
    idempotency_key TEXT UNIQUE NOT NULL,
    operator_name TEXT NOT NULL,
    -- drumcan-10 数据库层硬锁：远程请求位与非空载荷不得同册。
    CHECK (remote = 0 OR payload_len = 0)
);

CREATE TABLE IF NOT EXISTS folio_stub (
    folio_id INTEGER PRIMARY KEY,
    crc_hex TEXT NOT NULL,
    nom_bits INTEGER NOT NULL,
    dat_bits INTEGER NOT NULL,
    written_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS scrap_bin (
    id INTEGER PRIMARY KEY,
    channel TEXT NOT NULL,
    arbitration_id INTEGER NOT NULL,
    extended INTEGER NOT NULL,
    dlc INTEGER NOT NULL,
    payload_hex TEXT NOT NULL,
    sequence INTEGER NOT NULL,
    reasons TEXT NOT NULL,
    summary TEXT NOT NULL,
    received_ms INTEGER NOT NULL,
    wall_text TEXT NOT NULL,
    operator_name TEXT NOT NULL,
    nom_bits INTEGER NOT NULL,
    dat_bits INTEGER NOT NULL,
    nominal_bitrate INTEGER NOT NULL,
    data_bitrate INTEGER NOT NULL,
    -- drumcan-10 乙路径：rtr_pose=远程夹带暂扣；origin_json 留存原始请求；
    -- promoted_folio_id 记录摘位后单次升正的册页（NULL=尚未升册）。
    hold_kind TEXT NOT NULL DEFAULT '',
    origin_json TEXT NOT NULL DEFAULT '',
    promoted_folio_id INTEGER,
    promoted_at_ms INTEGER,
    promoted_by TEXT
);

CREATE INDEX IF NOT EXISTS idx_scrap_hold ON scrap_bin(hold_kind, promoted_folio_id);

-- 升册领取表：scrap_id 主键即单次领取权，并发升册只有一支能插入 claimed。
CREATE TABLE IF NOT EXISTS scrap_promotion (
    scrap_id INTEGER PRIMARY KEY,
    folio_id INTEGER,
    status TEXT NOT NULL CHECK (status IN ('claimed', 'done', 'failed')),
    operator_name TEXT NOT NULL,
    created_ms INTEGER NOT NULL,
    finished_ms INTEGER
);

CREATE TABLE IF NOT EXISTS occupancy (
    id INTEGER PRIMARY KEY,
    channel TEXT NOT NULL,
    nom_bits INTEGER NOT NULL,
    dat_bits INTEGER NOT NULL,
    nominal_bitrate INTEGER NOT NULL,
    data_bitrate INTEGER NOT NULL,
    at_ms INTEGER NOT NULL,
    source TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS seq_cursor (
    channel TEXT PRIMARY KEY,
    last_sequence INTEGER NOT NULL,
    last_ms INTEGER NOT NULL
);
"""

#: 旧库（drumcan-10 之前创建的 scrap_bin）需要补的列。
_SCRAP_MIGRATIONS = [
    ("hold_kind", "ALTER TABLE scrap_bin ADD COLUMN hold_kind TEXT NOT NULL DEFAULT ''"),
    ("origin_json", "ALTER TABLE scrap_bin ADD COLUMN origin_json TEXT NOT NULL DEFAULT ''"),
    ("promoted_folio_id", "ALTER TABLE scrap_bin ADD COLUMN promoted_folio_id INTEGER"),
    ("promoted_at_ms", "ALTER TABLE scrap_bin ADD COLUMN promoted_at_ms INTEGER"),
    ("promoted_by", "ALTER TABLE scrap_bin ADD COLUMN promoted_by TEXT"),
]


def _table_columns(conn: sqlite3.Connection, table: str) -> set[str]:
    return {row["name"] for row in conn.execute(f"PRAGMA table_info({table})").fetchall()}


def migrate(conn: sqlite3.Connection) -> None:
    """对已存在的旧库做幂等补列；新库的 SCHEMA 已含全部列。"""
    try:
        scrap_cols = _table_columns(conn, "scrap_bin")
    except sqlite3.Error:
        return
    for name, ddl in _SCRAP_MIGRATIONS:
        if name not in scrap_cols:
            conn.execute(ddl)
    conn.execute("CREATE INDEX IF NOT EXISTS idx_scrap_hold ON scrap_bin(hold_kind, promoted_folio_id)")
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS scrap_promotion (
            scrap_id INTEGER PRIMARY KEY,
            folio_id INTEGER,
            status TEXT NOT NULL CHECK (status IN ('claimed', 'done', 'failed')),
            operator_name TEXT NOT NULL,
            created_ms INTEGER NOT NULL,
            finished_ms INTEGER
        )
        """
    )


def connect() -> sqlite3.Connection:
    conn = sqlite3.connect(str(db_path()), isolation_level=None, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON")
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA busy_timeout=5000")
    return conn


def init_db() -> None:
    conn = connect()
    try:
        conn.executescript(SCHEMA)
        migrate(conn)
    finally:
        conn.close()


def row_dict(row: sqlite3.Row | None) -> dict | None:
    if row is None:
        return None
    return {key: row[key] for key in row.keys()}


def rows_dict(rows: list[sqlite3.Row]) -> list[dict]:
    return [{key: row[key] for key in row.keys()} for row in rows]
