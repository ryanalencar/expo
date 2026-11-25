import type { DefinedNativePlugin, NativeScope } from 'noxcturnal';
import path from 'path';

import {
  expoPluginInput,
  resolveInputFilename,
  isPathInsideRoot,
  type Noxcturnal,
  type NoxcturnalTransformInput,
} from '../noxcturnal-transformer';

interface ExpoRouterExportState {
  input: NoxcturnalTransformInput;
  enabled: boolean;
  isLoaderBundle: boolean;
  isServer: boolean;
  loaderReference?: string;
  performConstantFolding: boolean;
}

function isRemovedSpecifier(state: ExpoRouterExportState, exported: string): boolean {
  return state.isLoaderBundle ? exported !== 'loader' : exported === 'loader';
}

export function createExpoRouterServerExportsPlugin(
  nox: Noxcturnal
): DefinedNativePlugin<ExpoRouterExportState> {
  return nox.defineNativePlugin<ExpoRouterExportState>({
    name: 'expo-router-server-exports',
    editEffect: 'bindings',
    contract: {
      metadata: { writes: ['loaderReference', 'performConstantFolding'] },
    },
    createState: (context) => {
      const input = expoPluginInput(context);
      const routerRootOption = input.options.customTransformOptions?.routerRoot;
      const routerRoot = typeof routerRootOption === 'string' ? decodeURI(routerRootOption) : 'app';
      const absoluteRouterRoot = path.isAbsolute(routerRoot)
        ? routerRoot
        : path.join(input.projectRoot, routerRoot);
      return {
        input,
        enabled: isPathInsideRoot(absoluteRouterRoot, resolveInputFilename(input)),
        isLoaderBundle: String(input.options.customTransformOptions?.isLoaderBundle) === 'true',
        isServer: input.options.customTransformOptions?.environment === 'node',
        performConstantFolding: false,
      };
    },
    visitors: [
      nox.defineVisitor('ExportDefaultDeclaration', {}, (exportPath, state) => {
        if (!state.enabled) return;
        if (!state.isLoaderBundle) return;
        exportPath.remove();
        state.performConstantFolding = true;
      }),
      nox.defineVisitor(
        'ExportNamedDeclaration',
        {
          fields: ['source', 'exportKind'],
          scope: true,
          ancestry: {
            mode: 'parent',
            routes: {
              VariableDeclaration: {
                children: { declarations: { route: 'VariableDeclarator' } },
              },
            },
          },
          children: {
            declaration: {
              route: 'FunctionDeclaration|VariableDeclaration',
              fields: ['nodeKind', 'name', 'kind'],
              children: {
                declarations: {
                  route: 'VariableDeclarator',
                  children: {
                    id: {
                      route: 'Identifier|ObjectPattern|ArrayPattern',
                      fields: ['name'],
                    },
                  },
                },
              },
            },
            specifiers: { route: 'ExportSpecifier', fields: ['local', 'exported', 'exportKind'] },
          },
        },
        (exportPath, state) => {
          if (!state.enabled) return;
          if (exportPath.node.exportKind && exportPath.node.exportKind !== 'value') return;
          const specifiers = exportPath.getChildList('specifiers');
          if (specifiers.length > 0) {
            const retained = specifiers.filter((specifier) => {
              if (specifier.node.exportKind !== 'value') return true;
              if (specifier.node.exported === 'loader') {
                state.loaderReference = resolveInputFilename(state.input);
              }
              return !isRemovedSpecifier(state, specifier.node.exported);
            });
            if (retained.length === specifiers.length) return;
            state.performConstantFolding = true;
            if (exportPath.node.source == null) {
              const removed = specifiers.filter((specifier) => !retained.includes(specifier));
              for (const specifier of removed) {
                removeUnusedLocalDeclaration(exportPath.scope, specifier.node.local, removed);
              }
            }
            if (retained.length === 0) {
              exportPath.remove();
            } else {
              const source = exportPath.node.source;
              exportPath.replaceWith({
                kind: 'composite',
                parts: [
                  'export { ',
                  ...retained.flatMap((specifier, index) => [
                    ...(index === 0 ? [] : [', ']),
                    specifier.getSource(),
                  ]),
                  ' }',
                  ...(typeof source === 'string' ? [` from ${JSON.stringify(source)}`] : []),
                  ';',
                ],
              });
            }
            return;
          }
          if (exportPath.node.source) return;
          const declaration = exportPath.getChild('declaration');
          if (!declaration) return;
          if (declaration.node.type === 'Function') {
            const name = declaration.node.name;
            if (typeof name !== 'string') {
              throw declaration.buildCodeFrameError(
                'FunctionDeclaration route omitted its parsed declaration name'
              );
            }
            if (name === 'loader') {
              state.loaderReference = resolveInputFilename(state.input);
            }
            const remove = state.isLoaderBundle
              ? name !== 'loader'
              : name === 'loader' || (!state.isServer && name === 'generateMetadata');
            if (remove) {
              exportPath.remove();
              state.performConstantFolding = true;
            }
            return;
          }
          if (declaration.node.type !== 'VariableDeclaration') return;
          const declarators = declaration.getChildList('declarations');
          const retained = declarators.filter((declarator) => {
            const id = declarator.getChild('id');
            const name = id?.node.type === 'Identifier' ? id.node.name : undefined;
            if (name === 'loader') {
              state.loaderReference = resolveInputFilename(state.input);
            }
            return state.isLoaderBundle
              ? name === 'loader'
              : name !== 'loader' && (state.isServer || name !== 'generateMetadata');
          });
          if (retained.length === declarators.length) return;
          state.performConstantFolding = true;
          if (retained.length === 0) {
            exportPath.remove();
          } else {
            const kind = declaration.node.kind;
            if (typeof kind !== 'string') {
              throw declaration.buildCodeFrameError(
                'VariableDeclaration route omitted its parsed declaration kind'
              );
            }
            exportPath.replaceWith({
              kind: 'composite',
              parts: [
                `export ${kind} `,
                ...retained.flatMap((declarator, index) => [
                  ...(index === 0 ? [] : [', ']),
                  declarator.getSource(),
                ]),
                ';',
              ],
            });
          }
        }
      ),
    ],
    post(context, state) {
      if (!state.enabled) return;
      if (state.loaderReference) {
        context.metadata.set('loaderReference', state.loaderReference);
      }
      if (state.performConstantFolding) {
        context.metadata.set('performConstantFolding', true);
      }
    },
  });
}

function removeUnusedLocalDeclaration(
  scope: NativeScope,
  name: unknown,
  removedSpecifiers: readonly { readonly start: number; readonly end: number }[]
): void {
  if (typeof name !== 'string') return;
  const binding = scope.getBinding(name);
  const declaration = binding?.path;
  if (!binding || !declaration) return;
  const isInside = (
    range: { readonly start: number; readonly end: number },
    reference: { readonly start: number; readonly end: number }
  ) => reference.start >= range.start && reference.end <= range.end;
  // Type references such as `typeof getData` are neither reads nor writes.
  const isUsed = binding.references.some(
    (reference) =>
      (reference.read || reference.write) &&
      !isInside(declaration, reference) &&
      !removedSpecifiers.some((specifier) => isInside(specifier, reference))
  );
  if (isUsed) return;
  if (declaration.type === 'Function' || declaration.type === 'Class') {
    if (declaration.parent?.type === 'Program') declaration.remove();
    return;
  }
  const variableDeclaration = declaration.parentPath;
  if (
    declaration.type !== 'VariableDeclarator' ||
    variableDeclaration?.type !== 'VariableDeclaration' ||
    variableDeclaration.parent?.type !== 'Program'
  ) {
    return;
  }
  const declarators = variableDeclaration.getChildList('declarations');
  const retained = declarators.filter((declarator) => declarator.id !== declaration.id);
  if (retained.length === 0) {
    variableDeclaration.remove();
    return;
  }
  variableDeclaration.replaceWith({
    kind: 'composite',
    parts: [
      variableDeclaration.sourceText().slice(0, declarators[0]!.start - variableDeclaration.start),
      ...retained.flatMap((declarator, index) => [
        ...(index === 0 ? [] : [', ']),
        declarator.getSource(),
      ]),
      ';',
    ],
  });
}
