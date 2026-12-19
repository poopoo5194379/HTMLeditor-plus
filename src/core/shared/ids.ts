export type ProjectId = string & { readonly __brand: "ProjectId" };
export type DocumentId = string & { readonly __brand: "DocumentId" };
export type NodeId = string & { readonly __brand: "NodeId" };

export const newProjectId = (): ProjectId => `project_${crypto.randomUUID()}` as ProjectId;
export const newDocumentId = (): DocumentId => `document_${crypto.randomUUID()}` as DocumentId;
export const newNodeId = (): NodeId => `node_${crypto.randomUUID()}` as NodeId;
