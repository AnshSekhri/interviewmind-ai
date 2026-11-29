# RAG Systems Handbook

## Overview of Retrieval-Augmented Generation

Retrieval-Augmented Generation (RAG) combines a retriever with a language model. At query time the system searches an external knowledge source, selects the most relevant passages, and places them in the model's prompt so that the answer is grounded in those passages. RAG is preferred over fine-tuning when knowledge changes frequently, because updating the index is cheaper and faster than retraining model weights. It also lets the application cite its sources, which makes answers easier to verify.

## Chunking strategy

Documents must be split into chunks before they are embedded. Chunks that are too small lose context, while chunks that are too large dilute the embedding and waste prompt tokens. A good default is paragraph-aware splitting that never crosses a heading boundary, with a modest overlap of one or two sentences so that ideas spanning a boundary are not lost. Each chunk should keep metadata such as the document name, section heading and page number so that answers can cite their sources.

## Embeddings and vector search

An embedding model maps text to a dense vector so that semantically similar passages are close together. Retrieval embeds the user query with the same model and returns the nearest chunks by cosine similarity. For large collections an approximate nearest-neighbour index such as HNSW is used, which trades a small amount of recall for much lower latency. The embedding model must be the same for documents and queries; changing it requires re-embedding the whole collection.

## Hybrid retrieval and reranking

Pure vector search can miss exact identifiers such as product codes or error numbers. Hybrid retrieval combines lexical scoring such as BM25 with vector similarity and merges the scores. A cross-encoder reranker can then re-score the top candidates by reading the query and passage together, which usually improves precision at the cost of extra latency. Teams typically retrieve around twenty candidates and keep the best five after reranking.

## Evaluating a RAG system

Retrieval and generation must be evaluated separately. Retrieval quality is measured with recall at k, precision, and mean reciprocal rank against a labelled set of questions and relevant passages. Generation quality is measured with faithfulness, meaning that every claim is supported by the retrieved context, and with answer relevance. When answers are poor, first check whether the correct passage was retrieved at all; if it was not, improve chunking, hybrid search or query rewriting before touching the prompt.
