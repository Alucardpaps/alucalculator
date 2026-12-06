import { redirect } from 'next/navigation';

/** Old URL of the parametric part editor; it now lives at /part-modeler/. */
export default function LegacyPartEditorRedirect() {
  redirect('/part-modeler/');
}
