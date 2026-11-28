import obsidian from "eslint-plugin-obsidianmd";
import tseslint from "typescript-eslint";
import noUnsanitized from "eslint-plugin-no-unsanitized";

export default [{
  files: ["src/**/*.{ts,js}"],
  languageOptions: {
    parser: tseslint.parser,
    parserOptions: { projectService: { allowDefaultProject: ["src/frame-bootstrap.js"] } }
  },
  plugins: { obsidianmd: obsidian, "no-unsanitized": noUnsanitized },
  rules: {
    "obsidianmd/no-forbidden-elements": "error",
    "obsidianmd/no-static-styles-assignment": "error",
    "obsidianmd/no-unsupported-api": "error",
    "no-unsanitized/method": "error",
    "no-unsanitized/property": "error"
  }
}];
