import './editor.css';
import { Loading } from '../../components/Loading';
import { lazy, Suspense } from 'react';
import type { CodeEditorProps } from '../../adapters/monaco/CodeEditor';
import type { DiffViewerProps } from '../../adapters/monaco/DiffViewer';
import type { YamlEditorProps } from '../../adapters/monaco/YamlEditor';

// Monaco is large: it is loaded when an editor is first shown, not with the app.
const YamlEditorLazy = lazy(() =>
  import('../../adapters/monaco/YamlEditor').then((m) => ({ default: m.YamlEditor })),
);
const DiffViewerLazy = lazy(() =>
  import('../../adapters/monaco/DiffViewer').then((m) => ({ default: m.DiffViewer })),
);

const CodeEditorLazy = lazy(() =>
  import('../../adapters/monaco/CodeEditor').then((m) => ({ default: m.CodeEditor })),
);

const fallback = <Loading label="Loading the editor…" />;

export function YamlEditor(props: YamlEditorProps) {
  return (
    <div className="kl-editor">
      <Suspense fallback={fallback}>
        <YamlEditorLazy {...props} />
      </Suspense>
    </div>
  );
}

export function DiffViewer(props: DiffViewerProps) {
  return (
    <div className="kl-editor">
      <Suspense fallback={fallback}>
        <DiffViewerLazy {...props} />
      </Suspense>
    </div>
  );
}

export function CodeEditor(props: CodeEditorProps) {
  return (
    <div className="kl-editor">
      <Suspense fallback={fallback}>
        <CodeEditorLazy {...props} />
      </Suspense>
    </div>
  );
}
