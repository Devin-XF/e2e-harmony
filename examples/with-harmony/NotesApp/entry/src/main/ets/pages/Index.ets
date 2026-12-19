/**
 * Notes: the app the HarmonyOS example tests are written against.
 *
 * One page lists notes with a search field, a "Show done" switch, a filter
 * select, an "Add note" row, and a checkbox on every note. Tapping a note
 * opens its detail page in the navigation stack, so the device's Back key
 * returns to the list. Every control carries the id a test addresses it by.
 *
 * Three things a device handles specially have a control each: a button
 * that asks for the camera (the system's permission request), a list whose
 * items drag onto a drop zone, and a page holding a web page.
 */

import { abilityAccessCtrl, common, Permissions, PermissionRequestResult } from '@kit.AbilityKit';
import { webview } from '@kit.ArkWeb';

/** One note of the list. */
class Note {
  title: string;
  done: boolean;

  constructor(title: string, done: boolean) {
    this.title = title;
    this.done = done;
  }
}

/** An option of the filter select. */
interface FilterOption {
  value: string;
}

/** The note's detail page, in the navigation stack of `Index`. */
@Component
struct DetailPage {
  stack: NavPathStack = new NavPathStack();
  @State title: string = '';

  aboutToAppear(): void {
    const params = this.stack.getParamByName('detail') as string[];
    const first: string | undefined = params[0];
    this.title = first ?? '';
  }

  build() {
    NavDestination() {
      Column({ space: 16 }) {
        Text(this.title).id('detailTitle').fontSize(22).fontWeight(FontWeight.Bold)
        TextInput({ placeholder: 'Add a comment' }).id('commentInput')
        Button('Mark done').id('doneButton').onClick(() => {
          this.stack.pop();
        })
      }
      .width('100%')
      .height('100%')
      .padding(16)
    }
    .title('Note')
    .id('detailPage')
  }
}

/** A page holding a web page, as many apps do for shop, help, or sign-in pages. */
@Component
struct WebPage {
  stack: NavPathStack = new NavPathStack();
  controller: webview.WebviewController = new webview.WebviewController();

  build() {
    NavDestination() {
      Column({ space: 12 }) {
        Text('Web shop').id('webTitle').fontSize(22).fontWeight(FontWeight.Bold)
        Web({ src: $rawfile('shop.html'), controller: this.controller })
          .id('shopWeb')
          .width('100%')
          .layoutWeight(1)
      }
      .width('100%')
      .height('100%')
      .padding(16)
    }
    .title('Web shop')
    .id('webPage')
    .onBackPressed(() => {
      this.stack.pop();
      return true;
    })
  }
}

@Entry
@Component
struct Index {
  @State notes: Note[] = [
    new Note('Buy milk', false),
    new Note('Read a book', true),
    new Note('Call the dentist', false),
    new Note('Water the plants', true),
    new Note('Book train tickets', false),
    new Note('Renew the library card', false),
    new Note('Plan the weekend trip', true)
  ];
  @State query: string = '';
  @State showDone: boolean = true;
  @State newText: string = '';
  @State filter: string = 'all';
  @State cameraStatus: string = 'not requested';
  /** The note a drag started from. */
  @State dragging: string = '';
  pathStack: NavPathStack = new NavPathStack();

  /** The notes the list shows: those matching the search and the filter, without the done ones once they are hidden. */
  private visibleNotes(): Note[] {
    return this.notes.filter((note: Note) => {
      const matchesQuery = note.title.includes(this.query);
      const matchesFilter = this.filter === 'all' || (this.filter === 'done') === note.done;
      return matchesQuery && matchesFilter && (this.showDone || !note.done);
    });
  }

  private filterOptions(): FilterOption[] {
    const options: FilterOption[] = [{ value: 'All' }, { value: 'Active' }, { value: 'Done' }];
    return options;
  }

  /** Asks the system for the camera, which shows its own request dialog the first time. */
  private requestCamera(): void {
    const manager = abilityAccessCtrl.createAtManager();
    const permissions: Permissions[] = ['ohos.permission.CAMERA'];
    manager
      .requestPermissionsFromUser(getContext(this), permissions)
      .then((result: PermissionRequestResult) => {
        const granted: number | undefined = result.authResults[0];
        this.cameraStatus = granted === 0 ? 'granted' : 'denied';
      })
      .catch((error: Error) => {
        this.cameraStatus = 'failed';
      });
  }

  @Builder
  pageMap(name: string) {
    if (name === 'detail') {
      DetailPage({ stack: this.pathStack })
    } else if (name === 'web') {
      WebPage({ stack: this.pathStack })
    }
  }

  @Builder
  dragItem(title: string) {
    Text(title).padding(8).backgroundColor(0xFFEEEEEE)
  }

  build() {
    Navigation(this.pathStack) {
      Column({ space: 12 }) {
        Text('Notes').id('title').fontSize(28).fontWeight(FontWeight.Bold)
        TextInput({ placeholder: 'Search notes', text: this.query })
          .id('searchInput')
          .onChange((value: string) => {
            this.query = value;
          })
        Row({ space: 8 }) {
          Text('Show done').id('showDoneLabel')
          Toggle({ type: ToggleType.Switch, isOn: this.showDone })
            .id('showDoneToggle')
            .onChange((on: boolean) => {
              this.showDone = on;
            })
          Text('Show')
          Select(this.filterOptions())
            .id('filterSelect')
            .selected(this.filter === 'done' ? 2 : this.filter === 'active' ? 1 : 0)
            .onSelect((index: number) => {
              this.filter = index === 2 ? 'done' : index === 1 ? 'active' : 'all';
            })
        }
        .width('100%')
        Row({ space: 8 }) {
          TextInput({ placeholder: 'New note', text: this.newText })
            .id('newNoteInput')
            .layoutWeight(1)
            .onChange((value: string) => {
              this.newText = value;
            })
          Button('Add note')
            .id('addNoteButton')
            .onClick(() => {
              const title = this.newText.trim();
              if (title.length > 0) {
                this.notes = [new Note(title, false), ...this.notes];
                this.newText = '';
              }
            })
        }
        .width('100%')
        Row({ space: 8 }) {
          Button('Use camera').id('cameraButton').onClick(() => {
            this.requestCamera();
          })
          Text(this.cameraStatus).id('cameraStatus').layoutWeight(1)
          Button('Web shop').id('openWebButton').onClick(() => {
            this.pathStack.pushPath({ name: 'web' });
          })
        }
        .width('100%')
        Text('Drag a note here to delete it')
          .id('dropZone')
          .width('100%')
          .padding(12)
          .border({ width: 1, color: 0xFF999999, radius: 8 })
          .onDrop((event: DragEvent) => {
            // The note a drag started from is kept by the page, so the drop needs no data from the drag event.
            this.notes = this.notes.filter((note: Note) => note.title !== this.dragging);
          })
        List({ space: 8 }) {
          ForEach(this.visibleNotes(), (note: Note) => {
            ListItem() {
              Row({ space: 8 }) {
                Checkbox().select(note.done).id('noteCheckbox').onChange((on: boolean) => {
                  this.notes = this.notes.map((other: Note) => other === note ? new Note(other.title, on) : other);
                })
                Text(note.title).id('noteTitle').layoutWeight(1).fontColor(note.done ? Color.Gray : Color.Black)
              }
              .width('100%')
            }
            .id('noteItem')
            .onClick(() => {
              this.pathStack.pushPath({ name: 'detail', param: note.title });
            })
            .draggable(true)
            .onDragStart((event: DragEvent) => {
              this.dragging = note.title;
              const info: DragItemInfo = { builder: () => this.dragItem(note.title) };
              return info;
            })
          }, (note: Note) => note.title)
        }
        .id('noteList')
        .layoutWeight(1)
        .divider({ strokeWidth: 1, color: 0xFFDDDDDD })
      }
      .width('100%')
      .height('100%')
      .padding(16)
    }
    .id('notesNav')
    .navDestination(this.pageMap)
    .mode(NavigationMode.Stack)
    .hideTitleBar(true)
  }
}
