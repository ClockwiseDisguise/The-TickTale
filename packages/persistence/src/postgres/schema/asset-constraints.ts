import { ASSET_ID_PATTERN, MAX_ASSET_NAME_LENGTH } from '@ticktale/core';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { check } from 'drizzle-orm/pg-core';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';

/** 与 PostgreSQL bigint 时间戳列约束共用的 JS 安全整数上界。 */
const MAX_SAFE_TIMESTAMP = 9_007_199_254_740_991;
/** 与网络层素材 Data URL 体积上限一致。 */
const MAX_ASSET_IMAGE_DATA_URL_LENGTH = 2_800_000;
const ASSET_VERSION_PATTERN = '^[0-9a-f]{16}$';

/** CHECK 表达式里的常量用 sql.raw 输出，保证 drizzle 生成 DDL 时是字面量而非绑定参数。 */
function literal(value: number): SQL {
  return sql.raw(String(value));
}

function patternLiteral(pattern: string): SQL {
  return sql.raw(`'${pattern}'`);
}

export function assetIdFormatCondition(column: AnyPgColumn): SQL {
  return sql`${column} ~ ${patternLiteral(ASSET_ID_PATTERN.source)}`;
}

export function nullableAssetIdFormatCondition(column: AnyPgColumn): SQL {
  return sql`${column} is null or ${assetIdFormatCondition(column)}`;
}

export function assetNameLengthCondition(column: AnyPgColumn): SQL {
  return sql`char_length(${column}) between 1 and ${literal(MAX_ASSET_NAME_LENGTH)}`;
}

export function assetDataUrlCondition(column: AnyPgColumn, imageFormats: readonly string[]): SQL {
  const regex = `^data:image/(${imageFormats.join('|')})`;
  return sql`${column} ~ (${patternLiteral(regex)} || chr(59) || 'base64,[A-Za-z0-9+/]+={0,2}$') and char_length(${column}) <= ${literal(MAX_ASSET_IMAGE_DATA_URL_LENGTH)}`;
}

export function nullableAssetDataUrlCondition(column: AnyPgColumn, imageFormats: readonly string[]): SQL {
  return sql`${column} is null or (${assetDataUrlCondition(column, imageFormats)})`;
}

export function assetVersionFormatCondition(column: AnyPgColumn): SQL {
  return sql`${column} ~ ${patternLiteral(ASSET_VERSION_PATTERN)}`;
}

export function assetTimestampRangeCondition(column: AnyPgColumn): SQL {
  return sql`${column} between 0 and ${literal(MAX_SAFE_TIMESTAMP)}`;
}

export function nullableAssetTimestampRangeCondition(column: AnyPgColumn): SQL {
  return sql`${column} is null or ${assetTimestampRangeCondition(column)}`;
}

export function assetOrderedTimestampRangeCondition(column: AnyPgColumn, createdAt: AnyPgColumn): SQL {
  return sql`${column} between ${createdAt} and ${literal(MAX_SAFE_TIMESTAMP)}`;
}

export function nullableAssetOrderedTimestampRangeCondition(column: AnyPgColumn, createdAt: AnyPgColumn): SQL {
  return sql`${column} is null or ${assetOrderedTimestampRangeCondition(column, createdAt)}`;
}

export interface AssetCheckColumns {
  readonly id: AnyPgColumn;
  readonly name: AnyPgColumn;
  readonly image: AnyPgColumn;
  readonly version: AnyPgColumn;
  readonly createdAt: AnyPgColumn;
  readonly updatedAt: AnyPgColumn;
  readonly disabledAt: AnyPgColumn;
}

/** 生成三种装扮素材表共有的 CHECK 约束，素材专属约束放在 extraChecks 中保持原有顺序。 */
export function assetTableChecks(
  tableName: string,
  columns: AssetCheckColumns,
  imageFormats: readonly string[],
  extraChecks: ReturnType<typeof check>[] = [],
): ReturnType<typeof check>[] {
  return [
    check(`${tableName}_id_format`, assetIdFormatCondition(columns.id)),
    check(`${tableName}_name_length`, assetNameLengthCondition(columns.name)),
    check(`${tableName}_image_format`, assetDataUrlCondition(columns.image, imageFormats)),
    check(`${tableName}_version_format`, assetVersionFormatCondition(columns.version)),
    ...extraChecks,
    check(`${tableName}_created_at_safe`, assetTimestampRangeCondition(columns.createdAt)),
    check(`${tableName}_updated_at_safe`, assetOrderedTimestampRangeCondition(columns.updatedAt, columns.createdAt)),
    check(`${tableName}_disabled_at_safe`, nullableAssetOrderedTimestampRangeCondition(columns.disabledAt, columns.createdAt)),
  ];
}
