import { App, Setting } from 'obsidian';

// Helper function for setCssProps (may not be in types yet)
function setCssProps(element: HTMLElement, props: Record<string, string>): void {
	for (const [key, value] of Object.entries(props)) {
		element.style.setProperty(key.replace(/([A-Z])/g, '-$1').toLowerCase(), value);
	}
}
import { BaseWizardStep } from './BaseWizardStep';
import { WizardState, ExampleFrontmatter } from '../../types';
import { FrontmatterAnalyzer } from '../../utils/FrontmatterAnalyzer';
import { PathResolver } from '../../utils/PathResolver';

export class FrontmatterPropertiesStep extends BaseWizardStep {
	private frontmatterAnalyzer: FrontmatterAnalyzer;
	private examples: { [contentTypeId: string]: ExampleFrontmatter | undefined } = {};

	constructor(app: App, containerEl: HTMLElement, state: WizardState, onNext: () => void, onBack: () => void, onCancel: () => void) {
		super(app, containerEl, state, onNext, onBack, onCancel);
		this.frontmatterAnalyzer = new FrontmatterAnalyzer(app);
	}

	async display(): Promise<void> {
		const { containerEl } = this;

		// Clear only the step content, preserve navigation footer
		const existingWrapper = containerEl.querySelector('.frontmatter-step-content');
		if (existingWrapper) {
			existingWrapper.remove();
		}

		const stepContentWrapper = containerEl.createDiv({ cls: 'frontmatter-step-content' });

		stepContentWrapper.createEl('h2', { text: 'Frontmatter properties' });
		stepContentWrapper.createEl('p', {
			text: 'Map properties for each content type. We\'ll find example files to help you.'
		});

		for (const contentType of this.state.contentTypes) {
			if (!contentType.enabled) {
				continue;
			}

			// Create a wrapper for this content type's settings
			const contentTypeWrapper = stepContentWrapper.createDiv({ cls: 'content-type-settings' });

			// Find example file and all properties
			const pathResolver = new PathResolver(this.app);
			const folderPath = pathResolver.getFolderPathFromVaultRoot(contentType.folder, this.state.projectDetection);

			if (!this.examples[contentType.id]) {
				const example = await this.frontmatterAnalyzer.findExampleFile(folderPath, this.state.enableMdxSupport);
				if (example) {
					this.examples[contentType.id] = example;
				}
			}

			const example = this.examples[contentType.id];

			// Get ALL properties in this folder for better auto-detection
			const aggregateProps = await this.frontmatterAnalyzer.getPropertiesInFolder(folderPath, this.state.enableMdxSupport);
			// Create a dummy frontmatter object from all found keys for detector functions
			const dummyFrontmatter: Record<string, unknown> = {};
			aggregateProps.forEach(key => dummyFrontmatter[key] = null);

			contentTypeWrapper.createEl('h3', { text: contentType.name });

			if (example) {
				contentTypeWrapper.createEl('p', { text: `Example file: ${example.file}` });
				const preEl = contentTypeWrapper.createEl('pre', {
					text: example.rawYaml,
					cls: 'frontmatter-example'
				});
				// Style the pre element for better display
				setCssProps(preEl, {
					fontFamily: 'var(--font-monospace)',
					fontSize: '0.85em',
					whiteSpace: 'pre-wrap',
					overflowWrap: 'break-word',
					maxWidth: '100%',
					padding: '10px',
					backgroundColor: 'var(--background-secondary)',
					borderRadius: '4px',
					border: '1px solid var(--background-modifier-border)'
				});
			}

			// Check for underscore-prefixed files (needed for both init and toggle handler)
			const hasUnderscoreFiles = await this.frontmatterAnalyzer.hasUnderscoreFiles(folderPath);

			// Initialize properties if not exists
			if (!this.state.frontmatterProperties[contentType.id]) {
				const detectedDraft = this.frontmatterAnalyzer.autoDetectDraftProperty(dummyFrontmatter);
				const detectedTags = this.frontmatterAnalyzer.autoDetectTagsProperty(dummyFrontmatter);
				const detectedImage = this.frontmatterAnalyzer.autoDetectImageProperty(dummyFrontmatter);
				const detectedDesc = this.frontmatterAnalyzer.autoDetectDescriptionProperty(dummyFrontmatter, example?.frontmatter);
				const detectedTitle = this.frontmatterAnalyzer.autoDetectTitleProperty(dummyFrontmatter);
				const detectedDate = this.frontmatterAnalyzer.autoDetectDateProperty(dummyFrontmatter);

				// Prefer a detected draft property: if posts actually use a `draft:`
				// key, that's the convention, regardless of stray underscore-prefixed
				// files (e.g. `_template-post.md`, `_index.md`, which Astro ignores at
				// build and which are not drafts). Underscore-prefix draft mode is only
				// inferred as a fallback when no draft property exists in the content.
				const useDraftProperty = detectedDraft?.property ?? undefined;

				this.state.frontmatterProperties[contentType.id] = {
					titleProperty: detectedTitle || undefined,
					dateProperty: detectedDate || undefined,
					descriptionProperty: detectedDesc || undefined,
					tagsProperty: detectedTags || undefined,
					draftProperty: useDraftProperty,
					draftLogic: useDraftProperty === 'published' ? 'false-draft' : (useDraftProperty ? 'true-draft' : undefined),
					hasDraftStatus: !!useDraftProperty || hasUnderscoreFiles,
					imageProperty: detectedImage || undefined
				};
			}

			const props = this.state.frontmatterProperties[contentType.id];

			new Setting(contentTypeWrapper)
				.setName('Title property')
				.setDesc('The property that contains the title (like title, name, heading). Leave blank to use full file name instead.')
				.addText(text => {
					const detected = 'title';
					text.setPlaceholder(detected)
						.setValue(props.titleProperty || '')
						.onChange(value => {
							props.titleProperty = value.trim() || undefined;
						});
				});

			new Setting(contentTypeWrapper)
				.setName('Date property')
				.setDesc('The property that contains the date (like date, pubDate, publishedDate, publishDate). Leave blank to use file created date instead.')
				.addText(text => {
					const detected = example ? this.frontmatterAnalyzer.autoDetectDateProperty(example.frontmatter) : null;
					text.setPlaceholder(detected || 'date')
						.setValue(props.dateProperty || '')
						.onChange(value => {
							props.dateProperty = value.trim() || undefined;
						});
				});

			const descSetting = new Setting(contentTypeWrapper)
				.setName('Has description/summary?')
				.setDesc('Does this content type have a description or summary field?');

			let descTextSetting: Setting | null = null;

			descSetting.addToggle(toggle => toggle
				.setValue(!!props.descriptionProperty)
				.onChange(value => {
					if (value && !props.descriptionProperty) {
						props.descriptionProperty = example ?
							this.frontmatterAnalyzer.autoDetectDescriptionProperty(example.frontmatter) || 'description' :
							'description';
						// Show text field
						if (!descTextSetting) {
							descTextSetting = new Setting(contentTypeWrapper)
								.setName('Description property')
								.setDesc('The property that contains the description (like description, summary, excerpt, intro, snippet, blurb)')
								.addText(text => text
									.setValue(props.descriptionProperty || '')
									.onChange(value => {
										props.descriptionProperty = value.trim() || undefined;
									}));
							// Remove from current position and insert right after the toggle setting
							descTextSetting.settingEl.remove();
							descSetting.settingEl.insertAdjacentElement('afterend', descTextSetting.settingEl);
						}
					} else if (!value) {
						props.descriptionProperty = undefined;
						// Hide text field
						if (descTextSetting) {
							descTextSetting.settingEl.remove();
							descTextSetting = null;
						}
					}
				}));

			if (props.descriptionProperty) {
				descTextSetting = new Setting(contentTypeWrapper)
					.setName('Description property')
					.setDesc('The property that contains the description (like description, summary, excerpt, intro, snippet, blurb)')
					.addText(text => text
						.setValue(props.descriptionProperty || '')
						.onChange(value => {
							props.descriptionProperty = value.trim() || undefined;
						}));
				// Remove from current position and insert right after the toggle setting
				descTextSetting.settingEl.remove();
				descSetting.settingEl.insertAdjacentElement('afterend', descTextSetting.settingEl);
			}

			// Has Tags?
			const tagsSetting = new Setting(contentTypeWrapper)
				.setName('Has tags?')
				.setDesc('Does this content type have tags?');

			let tagsTextSetting: Setting | null = null;

			tagsSetting.addToggle(toggle => toggle
				.setValue(!!props.tagsProperty)
				.onChange(value => {
					if (value && !props.tagsProperty) {
						const detected = example ? this.frontmatterAnalyzer.autoDetectTagsProperty(example.frontmatter) : null;
						props.tagsProperty = detected || 'tags';
						// Show text field
						if (!tagsTextSetting) {
							tagsTextSetting = new Setting(contentTypeWrapper)
								.setName('Tags property')
								.setDesc('The property that contains tags (like tags, tag, categories, category). Leave blank if not applicable.')
								.addText(text => {
									const detected = example ? this.frontmatterAnalyzer.autoDetectTagsProperty(example.frontmatter) : null;
									text.setPlaceholder(detected || 'tags')
										.setValue(props.tagsProperty || '')
										.onChange(value => {
											props.tagsProperty = value.trim() || undefined;
										});
								});
							// Remove from current position and insert right after the toggle setting
							tagsTextSetting.settingEl.remove();
							tagsSetting.settingEl.insertAdjacentElement('afterend', tagsTextSetting.settingEl);
						}
					} else if (!value) {
						props.tagsProperty = undefined;
						// Hide text field
						if (tagsTextSetting) {
							tagsTextSetting.settingEl.remove();
							tagsTextSetting = null;
						}
					}
				}));

			if (props.tagsProperty) {
				tagsTextSetting = new Setting(contentTypeWrapper)
					.setName('Tags property')
					.setDesc('The property that contains tags (like tags, tag, categories, category). Leave blank if not applicable.')
					.addText(text => {
						const detected = example ? this.frontmatterAnalyzer.autoDetectTagsProperty(example.frontmatter) : null;
						text.setPlaceholder(detected || 'tags')
							.setValue(props.tagsProperty || '')
							.onChange(value => {
								props.tagsProperty = value.trim() || undefined;
							});
					});
				// Remove from current position and insert right after the toggle setting
				tagsTextSetting.settingEl.remove();
				tagsSetting.settingEl.insertAdjacentElement('afterend', tagsTextSetting.settingEl);
			}

			// Enable Draft Status
			const draftSetting = new Setting(contentTypeWrapper)
				.setName('Enable draft status')
				.setDesc('Property-based drafts use a property key (like draft). Underscore-only drafts use file prefix (_post.md) with no property.');

			let draftPropertySetting: Setting | null = null;
			let draftLogicSetting: Setting | null = null;

			// Initialize hasDraftStatus if not set (for backwards compatibility)
			if (props.hasDraftStatus === undefined) {
				props.hasDraftStatus = !!props.draftProperty;
			}

			draftSetting.addToggle(toggle => toggle
				.setValue(props.hasDraftStatus ?? !!props.draftProperty)
				.onChange(value => {
					props.hasDraftStatus = value;
					if (value && !props.draftProperty) {
						// Auto-detect the draft property from the example when the user
						// enables draft status. A `draft:` key in the content wins over
						// the presence of underscore-prefixed files (templates/indexes).
						const detectedDraft = example ? this.frontmatterAnalyzer.autoDetectDraftProperty(example.frontmatter) : null;
						props.draftProperty = detectedDraft?.property;
						// Fix logic only when we have a concrete property
						if (props.draftProperty) {
							if (props.draftProperty === 'published') {
								props.draftLogic = 'false-draft';
							} else {
								props.draftLogic = 'true-draft';
							}
						}
						// Show fields
						if (!draftPropertySetting) {
							draftPropertySetting = new Setting(contentTypeWrapper)
								.setName('Draft property')
								.setDesc('The frontmatter property that contains draft status. Leave blank to use an underscore prefix instead.')
								.addText(text => {
									const detected = example ? this.frontmatterAnalyzer.autoDetectDraftProperty(example.frontmatter) : null;
									text.setPlaceholder(detected?.property || 'draft')
										.setValue(props.draftProperty || '')
										.onChange(value => {
											props.draftProperty = value.trim() || undefined;
											// Update logic based on property name
											if (value === 'published') {
												props.draftLogic = 'false-draft';
											} else if (value) {
												props.draftLogic = 'true-draft';
											}
											// Show/hide logic dropdown
											if (value && !draftLogicSetting) {
												draftLogicSetting = new Setting(contentTypeWrapper)
													.setName('Draft logic')
													.setDesc('How draft status is represented')
													.addDropdown(dropdown => dropdown
														.addOption('true-draft', 'true = draft')
														.addOption('false-draft', 'false = draft')
														.setValue(props.draftLogic || 'true-draft')
														.onChange(dropdownValue => {
															props.draftLogic = dropdownValue as 'true-draft' | 'false-draft';
														}));
												draftLogicSetting.settingEl.remove();
												if (draftPropertySetting) {
													draftPropertySetting.settingEl.insertAdjacentElement('afterend', draftLogicSetting.settingEl);
												}
											} else if (!value && draftLogicSetting) {
												draftLogicSetting.settingEl.remove();
												draftLogicSetting = null;
											}
										});
								});
							// Remove from current position and insert right after the toggle setting
							draftPropertySetting.settingEl.remove();
							draftSetting.settingEl.insertAdjacentElement('afterend', draftPropertySetting.settingEl);
						}
						// Show logic dropdown if property is set
						if (props.draftProperty && !draftLogicSetting) {
							draftLogicSetting = new Setting(contentTypeWrapper)
								.setName('Draft logic')
								.setDesc('How draft status is represented')
								.addDropdown(dropdown => dropdown
									.addOption('true-draft', 'true = draft')
									.addOption('false-draft', 'false = draft')
									.setValue(props.draftLogic || 'true-draft')
									.onChange(value => {
										props.draftLogic = value as 'true-draft' | 'false-draft';
									}));
							// Remove from current position and insert right after the draft property setting
							draftLogicSetting.settingEl.remove();
							if (draftPropertySetting !== null) {
								draftPropertySetting.settingEl.insertAdjacentElement('afterend', draftLogicSetting.settingEl);
							}
						}
					} else if (!value) {
						props.draftProperty = undefined;
						props.draftLogic = undefined;
						props.hasDraftStatus = false;
						// Hide fields
						if (draftPropertySetting) {
							draftPropertySetting.settingEl.remove();
							draftPropertySetting = null;
						}
						if (draftLogicSetting) {
							draftLogicSetting.settingEl.remove();
							draftLogicSetting = null;
						}
					}
				}));

			if (props.hasDraftStatus) {
				draftPropertySetting = new Setting(contentTypeWrapper)
					.setName('Draft property')
					.setDesc('The frontmatter property that contains draft status. Leave blank to use an underscore prefix instead.')
					.addText(text => {
						const detected = example ? this.frontmatterAnalyzer.autoDetectDraftProperty(example.frontmatter) : null;
						text.setPlaceholder(detected?.property || 'draft')
							.setValue(props.draftProperty || '')
							.onChange(value => {
								props.draftProperty = value.trim() || undefined;
								// Update logic based on property name
								if (value === 'published') {
									props.draftLogic = 'false-draft';
								} else if (value) {
									props.draftLogic = 'true-draft';
								}
								// Show/hide logic dropdown
								if (value && !draftLogicSetting) {
									draftLogicSetting = new Setting(contentTypeWrapper)
										.setName('Draft logic')
										.setDesc('How draft status is represented')
										.addDropdown(dropdown => dropdown
											.addOption('true-draft', 'true = draft')
											.addOption('false-draft', 'false = draft')
											.setValue(props.draftLogic || 'true-draft')
											.onChange(dropdownValue => {
												props.draftLogic = dropdownValue as 'true-draft' | 'false-draft';
											}));
									draftLogicSetting.settingEl.remove();
									if (draftPropertySetting) {
										draftPropertySetting.settingEl.insertAdjacentElement('afterend', draftLogicSetting.settingEl);
									}
								} else if (!value && draftLogicSetting) {
									draftLogicSetting.settingEl.remove();
									draftLogicSetting = null;
								}
							});
					});
				// Remove from current position and insert right after the toggle setting
				draftPropertySetting.settingEl.remove();
				draftSetting.settingEl.insertAdjacentElement('afterend', draftPropertySetting.settingEl);

				if (props.draftProperty) {
					draftLogicSetting = new Setting(contentTypeWrapper)
						.setName('Draft logic')
						.setDesc('How draft status is represented')
						.addDropdown(dropdown => dropdown
							.addOption('true-draft', 'true = draft')
							.addOption('false-draft', 'false = draft')
							.setValue(props.draftLogic || 'true-draft')
							.onChange(value => {
								props.draftLogic = value as 'true-draft' | 'false-draft';
							}));
					// Remove from current position and insert right after the draft property setting
					draftLogicSetting.settingEl.remove();
					if (draftPropertySetting !== null) {
						draftPropertySetting.settingEl.insertAdjacentElement('afterend', draftLogicSetting.settingEl);
					}
				}
			}

			// Has Image Property?
			const imageSetting = new Setting(contentTypeWrapper)
				.setName('Has image/cover property?')
				.setDesc('Does this content type have an image or cover property? Used for Bases CMS cover images and Image Manager.');

			let imageTextSetting: Setting | null = null;

			imageSetting.addToggle(toggle => toggle
				.setValue(!!props.imageProperty)
				.onChange(value => {
					if (value && !props.imageProperty) {
						const detected = example ? this.frontmatterAnalyzer.autoDetectImageProperty(example.frontmatter) : null;
						props.imageProperty = detected || 'image';
						// Show text field
						if (!imageTextSetting) {
							imageTextSetting = new Setting(contentTypeWrapper)
								.setName('Image property')
								.setDesc('The property that contains the image/cover (like image, cover). Use dot-notation for nested properties (e.g., image.src). Leave blank if not applicable.')
								.addText(text => {
									const detected = example ? this.frontmatterAnalyzer.autoDetectImageProperty(example.frontmatter) : null;
									text.setPlaceholder(detected || 'image')
										.setValue(props.imageProperty || '')
										.onChange(value => {
											props.imageProperty = value.trim() || undefined;
										});
								});
							// Remove from current position and insert right after the toggle setting
							imageTextSetting.settingEl.remove();
							imageSetting.settingEl.insertAdjacentElement('afterend', imageTextSetting.settingEl);
						}
					} else if (!value) {
						props.imageProperty = undefined;
						// Hide text field
						if (imageTextSetting) {
							imageTextSetting.settingEl.remove();
							imageTextSetting = null;
						}
					}
				}));

			if (props.imageProperty) {
				imageTextSetting = new Setting(contentTypeWrapper)
					.setName('Image property')
					.setDesc('The property that contains the image/cover (like image, cover). Use dot-notation for nested properties (e.g., image.src). Leave blank if not applicable.')
					.addText(text => {
						const detected = example ? this.frontmatterAnalyzer.autoDetectImageProperty(example.frontmatter) : null;
						text.setPlaceholder(detected || 'image')
							.setValue(props.imageProperty || '')
							.onChange(value => {
								props.imageProperty = value.trim() || undefined;
							});
					});
				// Remove from current position and insert right after the toggle setting
				imageTextSetting.settingEl.remove();
				imageSetting.settingEl.insertAdjacentElement('afterend', imageTextSetting.settingEl);
			}

			// Template editor
			contentTypeWrapper.createEl('h4', { text: 'Template' });
			contentTypeWrapper.createEl('p', {
				text: 'Edit the template that will be used when creating new files of this content type. Use {{title}} and {{date}} as variables. Note: {{title}} should be in quotes (like title: "{{title}}"), while {{date}} should not be in quotes (like date: {{date}}).'
			});

			// Always regenerate the template from current properties to avoid stale
			// cached templates (e.g. a draft property that was removed)
			{
				const pathResolver2 = new PathResolver(this.app);
				const folderPath2 = pathResolver2.getFolderPathFromVaultRoot(contentType.folder, this.state.projectDetection);
				const aggregateProps = await this.frontmatterAnalyzer.getPropertiesInFolder(folderPath2, this.state.enableMdxSupport);
				props.template = this.generateDefaultTemplate(props, example, aggregateProps);
			}

			const templateTextArea = contentTypeWrapper.createEl('textarea', {
				cls: 'template-editor',
				attr: {
					rows: '10',
					style: 'width: 100%; font-family: monospace;',
					spellcheck: 'false'
				}
			});
			templateTextArea.value = props.template || '';
			templateTextArea.addEventListener('input', (e) => {
				const target = e.target as HTMLTextAreaElement;
				props.template = target.value;
			});
		}
	}

	private generateDefaultTemplate(props: { titleProperty?: string; dateProperty?: string; descriptionProperty?: string; tagsProperty?: string; draftProperty?: string; draftLogic?: 'true-draft' | 'false-draft'; imageProperty?: string }, example: ExampleFrontmatter | undefined, aggregateProps: Set<string>): string {
		let template = '---\n';

		// Parse the original YAML to maintain order
		if (example && example.rawYaml) {
			// Parse the raw YAML line by line to maintain order
			// ONLY process top-level properties (no leading whitespace) to avoid nested YAML keys
			const lines = example.rawYaml.split('\n');
			const topLevelLines = lines.filter(line => line.length > 0 && !line.startsWith(' ') && !line.startsWith('\t') && !line.startsWith('#'));
			const processedProps = new Set<string>();

			// First, add title property if it's detected/enabled (ALWAYS include it)
			let titleAdded = false;
			if (props.titleProperty) {
				for (const line of topLevelLines) {
					const trimmed = line.trim();
					if (!trimmed) continue;

					const colonIndex = trimmed.indexOf(':');
					if (colonIndex > 0) {
						const prop = trimmed.substring(0, colonIndex).trim();
						if (prop === props.titleProperty) {
							template += `${props.titleProperty}: "{{title}}"\n`;
							titleAdded = true;
							processedProps.add(prop);
							continue;
						}
					}
				}
				if (!titleAdded) {
					template += `${props.titleProperty}: "{{title}}"\n`;
					// Marked as written, or step 4 writes it again from the folder's other files whenever the example file has no title of its own.
					processedProps.add(props.titleProperty);
				}
			}

			// 2. Add date property if it's detected/enabled (ALWAYS include it)
			let dateAdded = false;
			if (props.dateProperty) {
				for (const line of topLevelLines) {
					const trimmed = line.trim();
					if (!trimmed) continue;

					const colonIndex = trimmed.indexOf(':');
					if (colonIndex > 0) {
						const prop = trimmed.substring(0, colonIndex).trim();
						if (prop === props.dateProperty && !processedProps.has(prop)) {
							template += `${props.dateProperty}: {{date}}\n`;
							dateAdded = true;
							processedProps.add(prop);
							continue;
						}
					}
				}
				if (!dateAdded && !processedProps.has(props.dateProperty)) {
					template += `${props.dateProperty}: {{date}}\n`;
					processedProps.add(props.dateProperty);
				}
			}

			// 3. Then process other top-level lines in order
			for (const line of topLevelLines) {
				const trimmed = line.trim();
				if (!trimmed) continue;

				const colonIndex = trimmed.indexOf(':');
				if (colonIndex > 0) {
					const prop = trimmed.substring(0, colonIndex).trim();

					// Skip if already processed (title or primary date)
					if (processedProps.has(prop)) {
						continue;
					}

					// Handle description property
					if (prop === props.descriptionProperty) {
						template += `${prop}: ""\n`;
						processedProps.add(prop);
						continue;
					}

					// Draft property: only include when draftProperty is set; use our template value
					if (prop === props.draftProperty && props.draftProperty) {
						const draftValue = props.draftLogic === 'false-draft' ? 'false' : 'true';
						template += `${prop}: ${draftValue}\n`;
						processedProps.add(prop);
						continue;
					}
					if ((prop === 'draft' || prop === 'published' || prop === 'visible') && !props.draftProperty) {
						processedProps.add(prop);
						continue;
					}

					// Process other properties
					const value = example.frontmatter[prop];
					if (this.isNestedObject(value)) {
						// Preserve nested structure (e.g. image: { src, alt }) with cleared scalars.
						// Wins over the special-prop branches above so any property that's nested
						// in the example stays nested in the template.
						template += `${prop}:${this.renderClearedYaml(value, 2)}`;
					} else if (value === null || value === undefined) {
						template += `${prop}:\n`;
					} else if (Array.isArray(value)) {
						template += `${prop}: []\n`;
					} else if (typeof value === 'boolean') {
						template += `${prop}: ${value}\n`;
					} else if (typeof value === 'number') {
						template += `${prop}: ${value}\n`;
					} else if (typeof value === 'string') {
						// DO NOT auto-add {{date}} to secondary properties anymore to avoid "updated: {{date}}" spam
						// Just use an empty string as a placeholder for unknown strings
						template += `${prop}: ""\n`;
					} else {
						template += `${prop}: ""\n`;
					}

					processedProps.add(prop);
				}
			}

			// 4. Finally, add any missing properties that were found in the folder but weren't in the example
			// Skip properties that are redundant variants of already-mapped properties
			const descVariants = new Set(['description', 'summary', 'excerpt', 'intro', 'snippet', 'blurb', 'metaDescription', 'meta_description']);
			for (const prop of aggregateProps) {
				if (processedProps.has(prop)) continue;

				// Skip description-like properties if we already have a description property mapped
				if (props.descriptionProperty && prop !== props.descriptionProperty && descVariants.has(prop)) {
					continue;
				}

				if (prop === props.titleProperty) {
					template += this.renderPropertyPath(prop, '"{{title}}"');
				} else if (prop === props.dateProperty) {
					template += this.renderPropertyPath(prop, '{{date}}');
				} else if (prop === props.descriptionProperty) {
					template += this.renderPropertyPath(prop, '""');
				} else if (prop === props.tagsProperty) {
					template += this.renderPropertyPath(prop, '[]');
				} else if (prop === props.imageProperty) {
					template += this.renderPropertyPath(prop, '""');
				} else if (prop === props.draftProperty) {
					const draftValue = props.draftLogic === 'false-draft' ? 'false' : 'true';
					template += this.renderPropertyPath(prop, draftValue);
				} else if ((prop === 'draft' || prop === 'published' || prop === 'visible') && !props.draftProperty) {
					// Skip draft-related properties when using underscore prefix mode
				} else {
					// Generic fallback
					template += this.renderPropertyPath(prop, '""');
				}
				processedProps.add(prop);
			}
		} else {
			// Default template if no example - only include properties that are set
			if (props.titleProperty) {
				template += this.renderPropertyPath(props.titleProperty, '"{{title}}"');
			}
			if (props.dateProperty) {
				template += this.renderPropertyPath(props.dateProperty, '{{date}}');
			}
			if (props.descriptionProperty) {
				template += this.renderPropertyPath(props.descriptionProperty, '""');
			}
			if (props.tagsProperty) {
				template += this.renderPropertyPath(props.tagsProperty, '[]');
			}
			if (props.imageProperty) {
				template += this.renderPropertyPath(props.imageProperty, '""');
			}
			if (props.draftProperty) {
				const draftValue = props.draftLogic === 'false-draft' ? 'false' : 'true';
				template += this.renderPropertyPath(props.draftProperty, draftValue);
			}
		}

		template += '---\n';
		return template;
	}

	/**
	 * Renders a property key as YAML, expanding dot-notation into nested objects.
	 * E.g., 'image.src' -> 'image:\n  src: defaultVal\n'
	 */
	private renderPropertyPath(prop: string, defaultVal: string): string {
		if (!prop.includes('.')) {
			return `${prop}: ${defaultVal}\n`;
		}
		const parts = prop.split('.');
		let result = `${parts[0]}:\n`;
		let indent = '  ';
		for (let i = 1; i < parts.length - 1; i++) {
			result += `${indent}${parts[i]}:\n`;
			indent += '  ';
		}
		result += `${indent}${parts[parts.length - 1]}: ${defaultVal}\n`;
		return result;
	}

	/**
	 * Detects a plain nested object — something we should render as nested YAML
	 * rather than flatten to a scalar default. Excludes arrays and Dates.
	 */
	private isNestedObject(value: unknown): value is Record<string, unknown> {
		return value !== null
			&& typeof value === 'object'
			&& !Array.isArray(value)
			&& !(value instanceof Date);
	}

	/**
	 * Render a parsed frontmatter value as YAML with scalar values cleared to
	 * sensible placeholder defaults, preserving nested object structure. Returns
	 * a fragment intended to be appended directly after `${prop}:` (so it
	 * starts with either ` ` for inline scalars or `\n` for nested keys).
	 */
	private renderClearedYaml(value: unknown, indent: number): string {
		if (value === null || value === undefined) {
			return '\n';
		}
		if (Array.isArray(value)) {
			return ' []\n';
		}
		if (value instanceof Date) {
			return ' ""\n';
		}
		if (typeof value === 'object') {
			const pad = ' '.repeat(indent);
			let out = '\n';
			for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
				out += `${pad}${k}:${this.renderClearedYaml(v, indent + 2)}`;
			}
			return out;
		}
		if (typeof value === 'boolean' || typeof value === 'number') {
			return ` ${value}\n`;
		}
		// Strings and any other scalar type — clear to empty string placeholder
		return ' ""\n';
	}

	validate(): boolean {
		// Validation: titleProperty is required (but can be empty string, will use file.fullname)
		// Actually, titleProperty can be blank - if blank, it will use file.fullname as fallback
		// So validation should always pass - the step is optional
		return true;
	}

	getTitle(): string {
		return 'Frontmatter properties';
	}

	getDescription(): string {
		return 'Map frontmatter properties';
	}
}

