import { ApiEndpointsPatch, ApiEndpointsMergeResult, mergeApiEndpointsSource } from './api_endpoints_merge';

/** Patch shape shared with ApiEndpoints because both registries use the same safe class-member merge rules. */
export type ApiRequestKeysPatch = ApiEndpointsPatch;

/** Merge one Feature's request-key group into an existing ApiRequestKeys registry. */
export function mergeApiRequestKeysSource(source: string, patch: ApiRequestKeysPatch): ApiEndpointsMergeResult {
  return mergeApiEndpointsSource(source, patch);
}

/** Create a new request-key registry when the configured file does not exist yet. */
export function renderApiRequestKeysSource(patch: ApiRequestKeysPatch): string {
  const members = patch.members
    .map((member) => member.trim().split('\n').map((line) => `  ${line}`).join('\n'))
    .join('\n\n');
  return `final class ${patch.rootClassName} {\n  const ${patch.rootClassName}._();\n  ${patch.accessorDeclaration.trim()}\n}\n\nfinal class ${patch.featureClassName} {\n  ${patch.featureConstructor.trim()}${members ? `\n\n${members}` : ''}\n}\n`;
}
