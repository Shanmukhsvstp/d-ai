import json
import re
from datetime import date, datetime, time
from decimal import Decimal, InvalidOperation
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import (
    BigInteger,
    Boolean,
    Column,
    Date,
    DateTime,
    Float,
    Integer,
    JSON,
    MetaData,
    Numeric,
    String,
    Table,
    Time,
    Text,
    and_,
    delete,
    insert,
    inspect,
    select,
    update,
)
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.database import get_db
from app.handlers.auth import get_current_user
from app.models.models import User


router = APIRouter(prefix="/playground", tags=["playground"])

TABLE_NAME_PATTERN = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,62}$")
NEW_TABLE_TYPES = {
    "TEXT": Text,
    "VARCHAR": lambda: String(255),
    "INTEGER": Integer,
    "BIGINT": BigInteger,
    "DECIMAL": lambda: Numeric(18, 4),
    "BOOLEAN": Boolean,
    "TIMESTAMP": lambda: DateTime(timezone=True),
    "JSON": JSON,
}


class FilterCondition(BaseModel):
    model_config = ConfigDict(extra="forbid")

    table: str | None = None
    column: str
    operator: Literal[
        "equals",
        "not_equals",
        "contains",
        "starts_with",
        "ends_with",
        "greater_than",
        "less_than",
        "greater_or_equal",
        "less_or_equal",
        "is_null",
        "is_not_null",
        "in",
    ]
    value: Any = None


class JoinSpec(BaseModel):
    model_config = ConfigDict(extra="forbid")

    left_table: str
    left_column: str
    right_table: str
    right_column: str
    type: Literal["inner", "left"] = "inner"


class SortSpec(BaseModel):
    model_config = ConfigDict(extra="forbid")

    table: str | None = None
    column: str
    direction: Literal["asc", "desc"] = "asc"


class NewColumn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str
    type: Literal[
        "TEXT",
        "VARCHAR",
        "INTEGER",
        "BIGINT",
        "DECIMAL",
        "BOOLEAN",
        "TIMESTAMP",
        "JSON",
    ]
    nullable: bool = True
    primary_key: bool = False


class PlaygroundRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    action: Literal["select", "insert", "update", "delete", "create_table"]
    table: str | None = None
    columns: list[str] = Field(default_factory=list, max_length=100)
    joins: list[JoinSpec] = Field(default_factory=list, max_length=5)
    filters: list[FilterCondition] = Field(default_factory=list, max_length=25)
    order_by: list[SortSpec] = Field(default_factory=list, max_length=10)
    limit: int = Field(default=100, ge=1, le=500)
    values: dict[str, Any] = Field(default_factory=dict, max_length=100)
    new_table_name: str | None = None
    new_table_columns: list[NewColumn] = Field(default_factory=list, max_length=100)


async def require_admin(
    current_user: User = Depends(get_current_user),
) -> User:
    if not current_user.admin:
        raise HTTPException(
            status_code=403,
            detail="Database playground is restricted to administrators",
        )
    return current_user


async def _public_tables(db: AsyncSession) -> list[str]:
    connection = await db.connection()
    return await connection.run_sync(
        lambda sync_connection: inspect(sync_connection).get_table_names(
            schema="public"
        )
    )


async def _load_tables(
    db: AsyncSession,
    table_names: set[str],
) -> dict[str, Table]:
    available = set(await _public_tables(db))
    missing = table_names - available
    if missing:
        raise HTTPException(status_code=404, detail="One or more tables do not exist")

    connection = await db.connection()

    def reflect(sync_connection):
        metadata = MetaData()
        return {
            name: Table(
                name,
                metadata,
                schema="public",
                autoload_with=sync_connection,
            )
            for name in table_names
        }

    return await connection.run_sync(reflect)


def _column(table: Table, name: str):
    column = table.c.get(name)
    if column is None:
        raise HTTPException(status_code=422, detail=f"Unknown column: {name}")
    return column


def _coerce_value(column, value: Any):
    if value is None:
        return None

    try:
        if isinstance(column.type, Boolean):
            if isinstance(value, bool):
                return value
            if isinstance(value, str) and value.lower() in {"true", "false"}:
                return value.lower() == "true"
            raise ValueError
        if isinstance(column.type, Integer):
            if isinstance(value, bool):
                raise ValueError
            return int(value)
        if isinstance(column.type, Float):
            return float(value)
        if isinstance(column.type, Numeric):
            return Decimal(str(value))
        if isinstance(column.type, DateTime):
            return value if isinstance(value, datetime) else datetime.fromisoformat(
                value.replace("Z", "+00:00")
            )
        if isinstance(column.type, Date):
            return value if isinstance(value, date) else date.fromisoformat(value)
        if isinstance(column.type, Time):
            return value if isinstance(value, time) else time.fromisoformat(value)
        if isinstance(column.type, JSON) and isinstance(value, str):
            return json.loads(value)
    except (InvalidOperation, TypeError, ValueError):
        raise HTTPException(
            status_code=422,
            detail=f"Invalid value for column: {column.name}",
        ) from None
    return value


def _filters(
    filters: list[FilterCondition],
    tables: dict[str, Table],
    default_table: str,
):
    expressions = []
    for condition in filters:
        table_name = condition.table or default_table
        table = tables.get(table_name)
        if table is None:
            raise HTTPException(status_code=422, detail="Filter table is not selected")
        column = _column(table, condition.column)
        value = condition.value

        if condition.operator == "equals":
            value = _coerce_value(column, value)
            expression = column.is_(None) if value is None else column == value
        elif condition.operator == "not_equals":
            value = _coerce_value(column, value)
            expression = column.is_not(None) if value is None else column != value
        elif condition.operator in {"contains", "starts_with", "ends_with"}:
            if not isinstance(value, str):
                raise HTTPException(
                    status_code=422,
                    detail="Text filters require a string value",
                )
            if condition.operator == "contains":
                expression = column.contains(value, autoescape=True)
            elif condition.operator == "starts_with":
                expression = column.startswith(value, autoescape=True)
            else:
                expression = column.endswith(value, autoescape=True)
        elif condition.operator == "greater_than":
            expression = column > _coerce_value(column, value)
        elif condition.operator == "less_than":
            expression = column < _coerce_value(column, value)
        elif condition.operator == "greater_or_equal":
            expression = column >= _coerce_value(column, value)
        elif condition.operator == "less_or_equal":
            expression = column <= _coerce_value(column, value)
        elif condition.operator == "is_null":
            expression = column.is_(None)
        elif condition.operator == "is_not_null":
            expression = column.is_not(None)
        else:
            if not isinstance(value, list) or not value:
                raise HTTPException(
                    status_code=422,
                    detail="The 'in' filter requires a non-empty list",
                )
            expression = column.in_(
                [_coerce_value(column, item) for item in value]
            )
        expressions.append(expression)
    return expressions


def _required_table(request: PlaygroundRequest) -> str:
    if not request.table:
        raise HTTPException(status_code=422, detail="Choose a table")
    return request.table


@router.get("/schema")
async def get_playground_schema(
    _admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    connection = await db.connection()

    def read_schema(sync_connection):
        inspector = inspect(sync_connection)
        schema = []
        for table_name in inspector.get_table_names(schema="public"):
            primary_keys = set(
                inspector.get_pk_constraint(table_name, schema="public").get(
                    "constrained_columns"
                )
                or []
            )
            columns = inspector.get_columns(table_name, schema="public")
            schema.append(
                {
                    "name": table_name,
                    "columns": [
                        {
                            "name": column["name"],
                            "type": str(column["type"]),
                            "nullable": column["nullable"],
                            "has_default": column.get("default") is not None
                            or column.get("identity") is not None,
                            "primary_key": column["name"] in primary_keys,
                        }
                        for column in columns
                    ],
                }
            )
        return schema

    return {"tables": await connection.run_sync(read_schema)}


@router.post("/query")
async def run_playground_operation(
    request: PlaygroundRequest,
    _admin: User = Depends(require_admin),
    db: AsyncSession = Depends(get_db),
):
    if request.action == "create_table":
        name = request.new_table_name or ""
        if not TABLE_NAME_PATTERN.fullmatch(name) or name.lower().startswith(
            ("pg_", "sql_")
        ):
            raise HTTPException(
                status_code=422,
                detail="Use a table name with letters, numbers, and underscores",
            )
        if not request.new_table_columns:
            raise HTTPException(
                status_code=422,
                detail="Add at least one column to the new table",
            )
        column_names = [column.name for column in request.new_table_columns]
        if any(not TABLE_NAME_PATTERN.fullmatch(column) for column in column_names):
            raise HTTPException(
                status_code=422,
                detail="Use column names with letters, numbers, and underscores",
            )
        if len(set(column_names)) != len(column_names):
            raise HTTPException(status_code=422, detail="Column names must be unique")
        if name in set(await _public_tables(db)):
            raise HTTPException(status_code=409, detail="That table already exists")

        metadata = MetaData()
        columns = [
            Column(
                column.name,
                NEW_TABLE_TYPES[column.type](),
                primary_key=column.primary_key,
                nullable=column.nullable and not column.primary_key,
            )
            for column in request.new_table_columns
        ]
        table = Table(name, metadata, *columns, schema="public")
        connection = await db.connection()
        await connection.run_sync(table.create)
        await db.commit()
        return {"action": "create_table", "table": name, "success": True}

    base_name = _required_table(request)
    required_names = {base_name}
    for join in request.joins:
        required_names.update((join.left_table, join.right_table))
    for condition in request.filters:
        if condition.table:
            required_names.add(condition.table)
    for sort in request.order_by:
        if sort.table:
            required_names.add(sort.table)
    tables = await _load_tables(db, required_names)

    if request.action == "select":
        joined_names = {base_name}
        statement = select().select_from(tables[base_name])
        for join in request.joins:
            if join.left_table not in joined_names or join.right_table in joined_names:
                raise HTTPException(
                    status_code=422,
                    detail="Each join must connect a selected table to a new table",
                )
            on_clause = _column(
                tables[join.left_table], join.left_column
            ) == _column(tables[join.right_table], join.right_column)
            statement = statement.join(
                tables[join.right_table],
                on_clause,
                isouter=join.type == "left",
            )
            joined_names.add(join.right_table)

        selected_columns = request.columns or [
            f"{table_name}.{column.name}"
            for table_name in joined_names
            for column in tables[table_name].columns
        ]
        expressions = []
        for selected in selected_columns:
            if "." in selected:
                table_name, column_name = selected.split(".", 1)
            else:
                table_name, column_name = base_name, selected
            if table_name not in joined_names:
                raise HTTPException(
                    status_code=422,
                    detail="Selected columns must belong to joined tables",
                )
            expressions.append(
                _column(tables[table_name], column_name).label(
                    f"{table_name}.{column_name}"
                )
            )
        if not expressions:
            raise HTTPException(status_code=422, detail="Select at least one column")
        statement = statement.with_only_columns(*expressions)
        conditions = _filters(request.filters, tables, base_name)
        if conditions:
            statement = statement.where(and_(*conditions))
        for sort in request.order_by:
            table_name = sort.table or base_name
            if table_name not in joined_names:
                raise HTTPException(
                    status_code=422,
                    detail="Sort columns must belong to joined tables",
                )
            column = _column(tables[table_name], sort.column)
            statement = statement.order_by(
                column.asc() if sort.direction == "asc" else column.desc()
            )
        statement = statement.limit(request.limit)
        result = await db.execute(statement)
        rows = [dict(row) for row in result.mappings().all()]
        return {
            "action": "select",
            "rows": rows,
            "row_count": len(rows),
            "limit": request.limit,
        }

    table = tables[base_name]
    if request.action == "insert":
        if not request.values:
            raise HTTPException(status_code=422, detail="Enter at least one value")
        values = {
            name: _coerce_value(_column(table, name), value)
            for name, value in request.values.items()
        }
        result = await db.execute(insert(table).values(**values))
        await db.commit()
        return {"action": "insert", "affected_rows": result.rowcount}

    if request.action in {"update", "delete"}:
        if not request.filters:
            raise HTTPException(
                status_code=422,
                detail="Add at least one filter before changing or deleting rows",
            )
        conditions = _filters(request.filters, {base_name: table}, base_name)
        if request.action == "update":
            if not request.values:
                raise HTTPException(
                    status_code=422,
                    detail="Enter at least one value to update",
                )
            values = {
                name: _coerce_value(_column(table, name), value)
                for name, value in request.values.items()
            }
            statement = update(table).where(*conditions).values(**values)
        else:
            statement = delete(table).where(*conditions)
        result = await db.execute(statement)
        await db.commit()
        return {"action": request.action, "affected_rows": result.rowcount}

    raise HTTPException(status_code=422, detail="Unsupported operation")
