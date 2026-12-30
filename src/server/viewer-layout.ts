/**
 * Layout of the viewer on foldable phones and touch screens, added after the
 * viewer's own styles. On an upright open display (iPhone Duo: 669×867) the
 * comments rise from the bottom, so the document keeps its width.
 */
export const viewerLayoutStyle =
  "@media (pointer:coarse){" +
  ".action{height:44px;min-width:44px}.icon-button{width:44px;height:44px}.admin-embedded .topbar{padding-right:60px}" +
  ".comment-form input,.comment-form textarea,.annotation-form textarea,.thread-reply textarea{font-size:16px}" +
  ".comment-form input,.submit,.thread-reply button{height:44px}" +
  ".thread-actions{gap:4px;margin-left:-8px}.thread-actions button{min-width:44px;min-height:44px;padding:0 8px;font-size:.8rem}" +
  "}" +
  "@media (min-width:600px) and (max-width:900px) and (orientation:portrait){" +
  ".workspace{flex-direction:column}.preview-pane{min-height:0}" +
  ".comments-panel{width:100%;height:0;border-left:0;transition:height .2s ease}" +
  ".comments-open .comments-panel{position:static;width:100%;height:52%;border-left-width:0;border-top:1px solid #9996;box-shadow:none}" +
  ".comments-inner{width:100%}" +
  ".comment-form{grid-template-columns:minmax(0,1fr) auto}" +
  ".comment-form textarea{grid-area:1/1/2/-1;min-height:56px}.comment-form input{grid-area:2/1}.comment-form .submit{grid-area:2/2;padding:0 20px}" +
  "}";
