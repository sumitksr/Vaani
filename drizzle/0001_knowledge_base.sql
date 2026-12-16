CREATE TABLE "kb_chunks" (
	"id" serial PRIMARY KEY NOT NULL,
	"source" text NOT NULL,
	"product" text NOT NULL,
	"section" text NOT NULL,
	"text" text NOT NULL
);
